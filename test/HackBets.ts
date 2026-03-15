import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers, fhevm } from "hardhat";
import { HackBetsFactory, HackBetsMarket } from "../types";
import { expect } from "chai";

type Signers = {
  deployer: HardhatEthersSigner;
  alice: HardhatEthersSigner;
  bob: HardhatEthersSigner;
  charlie: HardhatEthersSigner;
};

async function deployFactoryFixture() {
  const factory = await ethers.getContractFactory("HackBetsFactory");
  const factoryContract = (await factory.deploy()) as unknown as HackBetsFactory;
  const factoryAddress = await factoryContract.getAddress();
  return { factoryContract, factoryAddress };
}

async function createMarketFixture(
  factoryContract: HackBetsFactory,
  organizer: HardhatEthersSigner,
  betAmountEth: string = "0.01",
) {
  const projectNames = ["ProjectAlpha", "ProjectBeta", "ProjectGamma"];
  const betAmount = ethers.parseEther(betAmountEth);
  const deadline = Math.floor(Date.now() / 1000) + 3600; // 1 hour from now

  const tx = await factoryContract
    .connect(organizer)
    .createMarket("ETHGlobal 2026", projectNames, betAmount, deadline);
  const receipt = await tx.wait();

  // Extract market address from event
  const event = receipt?.logs.find((log: any) => {
    try {
      return (
        factoryContract.interface.parseLog({
          topics: log.topics as string[],
          data: log.data,
        })?.name === "MarketCreated"
      );
    } catch {
      return false;
    }
  });

  const parsed = factoryContract.interface.parseLog({
    topics: event!.topics as string[],
    data: event!.data,
  });

  const marketAddress = parsed!.args.market;
  const marketContract = (await ethers.getContractAt("HackBetsMarket", marketAddress)) as unknown as HackBetsMarket;

  return { marketContract, marketAddress, projectNames, betAmount, deadline };
}

describe("HackBets", function () {
  let signers: Signers;

  before(async function () {
    const ethSigners = await ethers.getSigners();
    signers = {
      deployer: ethSigners[0],
      alice: ethSigners[1],
      bob: ethSigners[2],
      charlie: ethSigners[3],
    };
  });

  describe("HackBetsFactory", function () {
    let factoryContract: HackBetsFactory;

    beforeEach(async function () {
      if (!fhevm.isMock) {
        console.warn("This test suite cannot run on Sepolia Testnet");
        this.skip();
      }
      ({ factoryContract } = await deployFactoryFixture());
    });

    it("should create a market", async function () {
      const projectNames = ["ProjectA", "ProjectB"];
      const betAmount = ethers.parseEther("0.01");
      const deadline = Math.floor(Date.now() / 1000) + 3600;

      await expect(factoryContract.connect(signers.deployer).createMarket("TestHack", projectNames, betAmount, deadline))
        .to.emit(factoryContract, "MarketCreated");

      expect(await factoryContract.getMarketCount()).to.equal(1);
    });

    it("should reject market with < 2 projects", async function () {
      const betAmount = ethers.parseEther("0.01");
      const deadline = Math.floor(Date.now() / 1000) + 3600;

      await expect(
        factoryContract.connect(signers.deployer).createMarket("TestHack", ["OnlyOne"], betAmount, deadline),
      ).to.be.revertedWith("Need at least 2 projects");
    });

    it("should reject market with zero bet amount", async function () {
      const deadline = Math.floor(Date.now() / 1000) + 3600;

      await expect(
        factoryContract.connect(signers.deployer).createMarket("TestHack", ["A", "B"], 0, deadline),
      ).to.be.revertedWith("Bet amount must be > 0");
    });

    it("should track organizer markets", async function () {
      const betAmount = ethers.parseEther("0.01");
      const deadline = Math.floor(Date.now() / 1000) + 3600;

      await factoryContract.connect(signers.deployer).createMarket("Hack1", ["A", "B"], betAmount, deadline);
      await factoryContract.connect(signers.deployer).createMarket("Hack2", ["C", "D"], betAmount, deadline);

      const orgMarkets = await factoryContract.getOrganizerMarkets(signers.deployer.address);
      expect(orgMarkets.length).to.equal(2);
    });
  });

  describe("HackBetsMarket", function () {
    let factoryContract: HackBetsFactory;
    let marketContract: HackBetsMarket;
    let marketAddress: string;
    let betAmount: bigint;

    beforeEach(async function () {
      if (!fhevm.isMock) {
        console.warn("This test suite cannot run on Sepolia Testnet");
        this.skip();
      }
      ({ factoryContract } = await deployFactoryFixture());
      ({ marketContract, marketAddress, betAmount } = await createMarketFixture(factoryContract, signers.deployer));
    });

    it("should have correct initial state", async function () {
      expect(await marketContract.hackathonName()).to.equal("ETHGlobal 2026");
      expect(await marketContract.getProjectCount()).to.equal(3);
      expect(await marketContract.betAmount()).to.equal(betAmount);
      expect(await marketContract.resolved()).to.equal(false);
      expect(await marketContract.totalPool()).to.equal(0);
      expect(await marketContract.getBettorCount()).to.equal(0);
    });

    it("should accept encrypted bets", async function () {
      // Alice bets on project 0
      const encryptedChoice = await fhevm
        .createEncryptedInput(marketAddress, signers.alice.address)
        .add8(0)
        .encrypt();

      await expect(
        marketContract.connect(signers.alice).placeBet(encryptedChoice.handles[0], encryptedChoice.inputProof, {
          value: betAmount,
        }),
      ).to.emit(marketContract, "BetPlaced");

      expect(await marketContract.getBettorCount()).to.equal(1);
      expect(await marketContract.totalPool()).to.equal(betAmount);
      expect(await marketContract.hasBet(signers.alice.address)).to.equal(true);
    });

    it("should reject bet with wrong amount", async function () {
      const encryptedChoice = await fhevm
        .createEncryptedInput(marketAddress, signers.alice.address)
        .add8(0)
        .encrypt();

      await expect(
        marketContract.connect(signers.alice).placeBet(encryptedChoice.handles[0], encryptedChoice.inputProof, {
          value: ethers.parseEther("0.005"), // wrong amount
        }),
      ).to.be.revertedWithCustomError(marketContract, "WrongBetAmount");
    });

    it("should reject duplicate bets from same address", async function () {
      const enc1 = await fhevm.createEncryptedInput(marketAddress, signers.alice.address).add8(0).encrypt();

      await marketContract.connect(signers.alice).placeBet(enc1.handles[0], enc1.inputProof, {
        value: betAmount,
      });

      const enc2 = await fhevm.createEncryptedInput(marketAddress, signers.alice.address).add8(1).encrypt();

      await expect(
        marketContract.connect(signers.alice).placeBet(enc2.handles[0], enc2.inputProof, {
          value: betAmount,
        }),
      ).to.be.revertedWithCustomError(marketContract, "AlreadyBet");
    });

    it("should allow organizer to resolve market", async function () {
      // Place a bet first
      const enc = await fhevm.createEncryptedInput(marketAddress, signers.alice.address).add8(0).encrypt();
      await marketContract.connect(signers.alice).placeBet(enc.handles[0], enc.inputProof, { value: betAmount });

      await expect(marketContract.connect(signers.deployer).resolve(0)).to.emit(marketContract, "MarketResolved");

      expect(await marketContract.resolved()).to.equal(true);
      expect(await marketContract.winningProject()).to.equal(0);
    });

    it("should reject resolve from non-organizer", async function () {
      await expect(marketContract.connect(signers.alice).resolve(0)).to.be.revertedWithCustomError(
        marketContract,
        "OnlyOrganizer",
      );
    });

    it("should reject bets after resolution", async function () {
      await marketContract.connect(signers.deployer).resolve(0);

      const enc = await fhevm.createEncryptedInput(marketAddress, signers.alice.address).add8(0).encrypt();

      await expect(
        marketContract.connect(signers.alice).placeBet(enc.handles[0], enc.inputProof, { value: betAmount }),
      ).to.be.revertedWithCustomError(marketContract, "BettingClosed");
    });

    it("should allow organizer to cancel and refund", async function () {
      const enc = await fhevm.createEncryptedInput(marketAddress, signers.alice.address).add8(0).encrypt();
      await marketContract.connect(signers.alice).placeBet(enc.handles[0], enc.inputProof, { value: betAmount });

      const balanceBefore = await ethers.provider.getBalance(signers.alice.address);
      await marketContract.connect(signers.deployer).cancel();
      const balanceAfter = await ethers.provider.getBalance(signers.alice.address);

      expect(balanceAfter - balanceBefore).to.equal(betAmount);
    });
  });
});

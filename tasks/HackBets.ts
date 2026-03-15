import { FhevmType } from "@fhevm/hardhat-plugin";
import { task } from "hardhat/config";
import type { TaskArguments } from "hardhat/types";

task("task:create-market", "Create a new hackathon prediction market")
  .addParam("name", "Hackathon name")
  .addParam("projects", "Comma-separated project names")
  .addParam("betamount", "Bet amount in ETH (e.g. 0.01)")
  .addParam("deadline", "Deadline as unix timestamp")
  .setAction(async function (taskArguments: TaskArguments, hre) {
    const { ethers, deployments } = hre;

    const factoryDeployment = await deployments.get("HackBetsFactory");
    const factory = await ethers.getContractAt("HackBetsFactory", factoryDeployment.address);

    const signers = await ethers.getSigners();
    const projectNames = taskArguments.projects.split(",").map((s: string) => s.trim());
    const betAmount = ethers.parseEther(taskArguments.betamount);
    const deadline = parseInt(taskArguments.deadline);

    const tx = await factory
      .connect(signers[0])
      .createMarket(taskArguments.name, projectNames, betAmount, deadline);

    const receipt = await tx.wait();
    console.log(`Market created! tx: ${tx.hash}`);

    // Parse the MarketCreated event
    const event = receipt?.logs.find((log: any) => {
      try {
        return factory.interface.parseLog({ topics: log.topics as string[], data: log.data })?.name === "MarketCreated";
      } catch {
        return false;
      }
    });

    if (event) {
      const parsed = factory.interface.parseLog({ topics: event.topics as string[], data: event.data });
      console.log(`Market address: ${parsed?.args.market}`);
    }
  });

task("task:place-bet", "Place an encrypted bet on a hackathon market")
  .addParam("market", "Market contract address")
  .addParam("choice", "Project index to bet on (0-based)")
  .setAction(async function (taskArguments: TaskArguments, hre) {
    const { ethers, fhevm } = hre;

    await fhevm.initializeCLIApi();

    const signers = await ethers.getSigners();
    const market = await ethers.getContractAt("HackBetsMarket", taskArguments.market);

    const betAmount = await market.betAmount();
    const choice = parseInt(taskArguments.choice);

    // Encrypt the choice
    const encryptedChoice = await fhevm
      .createEncryptedInput(taskArguments.market, signers[0].address)
      .add8(choice)
      .encrypt();

    const tx = await market
      .connect(signers[0])
      .placeBet(encryptedChoice.handles[0], encryptedChoice.inputProof, {
        value: betAmount,
      });

    console.log(`Wait for tx: ${tx.hash}...`);
    const receipt = await tx.wait();
    console.log(`Bet placed! status=${receipt?.status}`);
  });

task("task:resolve-market", "Resolve a market with the winning project")
  .addParam("market", "Market contract address")
  .addParam("winner", "Winning project index (0-based)")
  .setAction(async function (taskArguments: TaskArguments, hre) {
    const { ethers } = hre;

    const signers = await ethers.getSigners();
    const market = await ethers.getContractAt("HackBetsMarket", taskArguments.market);

    const winner = parseInt(taskArguments.winner);
    const tx = await market.connect(signers[0]).resolve(winner);
    console.log(`Wait for tx: ${tx.hash}...`);
    const receipt = await tx.wait();
    console.log(`Market resolved! Winner index: ${winner}, status=${receipt?.status}`);
  });

task("task:market-info", "Get info about a hackathon market")
  .addParam("market", "Market contract address")
  .setAction(async function (taskArguments: TaskArguments, hre) {
    const { ethers } = hre;

    const market = await ethers.getContractAt("HackBetsMarket", taskArguments.market);

    const name = await market.hackathonName();
    const projects = await market.getAllProjects();
    const betAmount = await market.betAmount();
    const deadline = await market.deadline();
    const resolved = await market.resolved();
    const totalPool = await market.totalPool();
    const bettorCount = await market.getBettorCount();

    console.log(`Hackathon: ${name}`);
    console.log(`Projects: ${projects.join(", ")}`);
    console.log(`Bet amount: ${ethers.formatEther(betAmount)} ETH`);
    console.log(`Deadline: ${new Date(Number(deadline) * 1000).toISOString()}`);
    console.log(`Resolved: ${resolved}`);
    if (resolved) {
      const winner = await market.winningProject();
      console.log(`Winning project: ${projects[winner]} (index ${winner})`);
    }
    console.log(`Total pool: ${ethers.formatEther(totalPool)} ETH`);
    console.log(`Bettors: ${bettorCount}`);
  });

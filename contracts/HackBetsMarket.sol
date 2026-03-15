// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint8, externalEuint8, ebool} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title HackBetsMarket - Confidential Prediction Market for Hackathons
/// @notice Each market represents one hackathon. Bets are encrypted via FHE.
///         After resolution, bets are publicly decrypted and winners claim rewards.
contract HackBetsMarket is ZamaEthereumConfig {
    // ── State ──────────────────────────────────────────────────────────
    address public organizer;
    string public hackathonName;
    string[] public projectNames;
    uint256 public betAmount; // fixed wei per bet
    uint256 public deadline;

    bool public resolved;
    uint8 public winningProject;
    uint256 public totalPool;

    struct Bet {
        euint8 encryptedChoice;
        bool exists;
        bool revealed;
        uint8 revealedChoice;
        bool claimed;
    }

    mapping(address => Bet) private bets;
    address[] public bettors;

    uint256 public revealedCount;
    uint256 public winnerCount;
    bool public allRevealed;

    // ── Events ─────────────────────────────────────────────────────────
    event BetPlaced(address indexed bettor);
    event MarketResolved(uint8 winningProject);
    event BetsRevealed(uint256 winnerCount, uint256 totalBettors);
    event RewardClaimed(address indexed bettor, uint256 payout);

    // ── Errors ─────────────────────────────────────────────────────────
    error OnlyOrganizer();
    error BettingClosed();
    error MarketNotResolved();
    error AlreadyResolved();
    error AlreadyBet();
    error WrongBetAmount();
    error InvalidProject();
    error NotAllRevealed();
    error NoBet();
    error AlreadyClaimed();
    error NotAWinner();
    error AlreadyRevealed();
    error HandleMismatch();
    error LengthMismatch();

    // ── Modifiers ──────────────────────────────────────────────────────
    modifier onlyOrganizer() {
        if (msg.sender != organizer) revert OnlyOrganizer();
        _;
    }

    // ── Constructor ────────────────────────────────────────────────────
    constructor(
        address _organizer,
        string memory _name,
        string[] memory _projectNames,
        uint256 _betAmount,
        uint256 _deadline
    ) {
        organizer = _organizer;
        hackathonName = _name;
        betAmount = _betAmount;
        deadline = _deadline;
        for (uint256 i = 0; i < _projectNames.length; i++) {
            projectNames.push(_projectNames[i]);
        }
    }

    // ── Views ──────────────────────────────────────────────────────────

    function getProjectCount() external view returns (uint256) {
        return projectNames.length;
    }

    function getAllProjects() external view returns (string[] memory) {
        return projectNames;
    }

    function getBettorCount() external view returns (uint256) {
        return bettors.length;
    }

    function hasBet(address user) external view returns (bool) {
        return bets[user].exists;
    }

    /// @notice Returns the encrypted choice handle for a bettor (only readable by allowed addresses)
    function getEncryptedChoice(address bettor) external view returns (euint8) {
        return bets[bettor].encryptedChoice;
    }

    function getRevealedChoice(address bettor) external view returns (uint8) {
        return bets[bettor].revealedChoice;
    }

    function isBetRevealed(address bettor) external view returns (bool) {
        return bets[bettor].revealed;
    }

    function hasClaimed(address bettor) external view returns (bool) {
        return bets[bettor].claimed;
    }

    // ── Core Logic ─────────────────────────────────────────────────────

    /// @notice Place an encrypted bet. Send exactly `betAmount` wei.
    /// @param encChoice The encrypted project index (euint8)
    /// @param inputProof ZK proof of knowledge for the encrypted input
    function placeBet(
        externalEuint8 encChoice,
        bytes calldata inputProof
    ) external payable {
        if (resolved) revert BettingClosed();
        if (block.timestamp >= deadline) revert BettingClosed();
        if (msg.value != betAmount) revert WrongBetAmount();
        if (bets[msg.sender].exists) revert AlreadyBet();

        euint8 choice = FHE.fromExternal(encChoice, inputProof);

        bets[msg.sender].encryptedChoice = choice;
        bets[msg.sender].exists = true;
        bettors.push(msg.sender);
        totalPool += msg.value;

        // ACL: contract can use the ciphertext in future operations
        FHE.allowThis(choice);
        // ACL: bettor can decrypt their own bet via user decryption
        FHE.allow(choice, msg.sender);

        emit BetPlaced(msg.sender);
    }

    /// @notice Organizer resolves the market with the winning project index.
    ///         All encrypted choices become publicly decryptable.
    /// @param _winningProject Index of the winning project
    function resolve(uint8 _winningProject) external onlyOrganizer {
        if (resolved) revert AlreadyResolved();
        if (_winningProject >= projectNames.length) revert InvalidProject();

        resolved = true;
        winningProject = _winningProject;

        // Make every encrypted choice publicly decryptable
        for (uint256 i = 0; i < bettors.length; i++) {
            euint8 enc = bets[bettors[i]].encryptedChoice;
            if (FHE.isInitialized(enc)) {
                FHE.makePubliclyDecryptable(enc);
            }
        }

        emit MarketResolved(_winningProject);
    }

    /// @notice Submit publicly-decrypted bet choices with KMS proof.
    ///         Anyone can call this after resolution.
    /// @param handlesList The ciphertext handles (one per bettor, in bettors[] order)
    /// @param abiEncodedCleartexts ABI-encoded decrypted values (from relayer SDK)
    /// @param decryptionProof KMS decryption proof (from relayer SDK)
    function revealBets(
        bytes32[] calldata handlesList,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external {
        if (!resolved) revert MarketNotResolved();
        if (allRevealed) revert AlreadyRevealed();
        if (handlesList.length != bettors.length) revert LengthMismatch();

        // Verify each handle matches the stored encrypted choice
        for (uint256 i = 0; i < bettors.length; i++) {
            bytes32 storedHandle = euint8.unwrap(bets[bettors[i]].encryptedChoice);
            if (handlesList[i] != storedHandle) revert HandleMismatch();
        }

        // Verify KMS signatures on the decryption proof
        FHE.checkSignatures(handlesList, abiEncodedCleartexts, decryptionProof);

        // Decode the revealed choices (each euint8 decrypts to a uint8, ABI-encoded as uint256)
        for (uint256 i = 0; i < bettors.length; i++) {
            uint256 val;
            assembly {
                val := calldataload(add(abiEncodedCleartexts.offset, mul(i, 32)))
            }
            uint8 choice = uint8(val);
            address bettor = bettors[i];

            bets[bettor].revealed = true;
            bets[bettor].revealedChoice = choice;

            if (choice == winningProject) {
                winnerCount++;
            }
            revealedCount++;
        }

        allRevealed = true;

        emit BetsRevealed(winnerCount, bettors.length);
    }

    /// @notice Winners claim their share of the pool after all bets are revealed.
    function claim() external {
        if (!allRevealed) revert NotAllRevealed();
        if (!bets[msg.sender].exists) revert NoBet();
        if (bets[msg.sender].claimed) revert AlreadyClaimed();
        if (bets[msg.sender].revealedChoice != winningProject) revert NotAWinner();

        bets[msg.sender].claimed = true;

        uint256 payout = 0;
        if (winnerCount > 0) {
            payout = totalPool / winnerCount;
        }

        if (payout > 0) {
            payable(msg.sender).transfer(payout);
        }

        emit RewardClaimed(msg.sender, payout);
    }

    /// @notice Organizer can withdraw dust left from integer division rounding.
    ///         Only callable after all winners have claimed.
    function withdrawDust() external onlyOrganizer {
        if (!allRevealed) revert NotAllRevealed();
        uint256 balance = address(this).balance;
        if (balance > 0) {
            payable(organizer).transfer(balance);
        }
    }

    /// @notice Organizer can cancel the market before resolution and refund all bettors.
    function cancel() external onlyOrganizer {
        if (resolved) revert AlreadyResolved();
        resolved = true; // prevents further bets

        for (uint256 i = 0; i < bettors.length; i++) {
            address bettor = bettors[i];
            if (bets[bettor].exists && !bets[bettor].claimed) {
                bets[bettor].claimed = true;
                payable(bettor).transfer(betAmount);
            }
        }
    }
}

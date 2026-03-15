# HackBets - Smart Contracts

A confidential prediction market for hackathons where your bets stay hidden until the winners are announced. Powered by Zama's fhEVM (Fully Homomorphic Encryption).

## Overview

HackBets lets hackathon organizers create prediction markets where attendees bet on which projects will win — with fully encrypted positions. No one can see who bet on what until results drop, eliminating social pressure and front-running.

### How It Works

1. **Organizer creates a market** with project names, a fixed bet amount, and a deadline
2. **Attendees place encrypted bets** — their project choice is encrypted on-chain using FHE
3. **After hackathon results**, the organizer resolves the market with the winning project
4. **Bets are publicly decrypted** via the Zama KMS with cryptographic proofs
5. **Winners claim their share** of the pool

### Contracts

- **HackBetsFactory.sol** — Deploys new market instances for each hackathon
- **HackBetsMarket.sol** — Individual prediction market with encrypted betting, resolution, reveal, and claim logic

### Key FHE Features

- `euint8` encrypted project choices — nobody can read your bet
- `FHE.fromExternal()` with ZK proof of knowledge for input validation
- `FHE.makePubliclyDecryptable()` after resolution for transparent reveals
- `FHE.checkSignatures()` for on-chain verification of KMS decryption proofs
- Full ACL management (`FHE.allow`, `FHE.allowThis`)

## Setup

```bash
npm install
npx hardhat compile
npx hardhat test
```

### Environment Variables

Set via `npx hardhat vars set`:

- `MNEMONIC` — Wallet seed phrase
- `INFURA_API_KEY` — Sepolia RPC access
- `ETHERSCAN_API_KEY` — Contract verification (optional)

## Deploy

```bash
# Local
npx hardhat node
npx hardhat deploy --network localhost

# Sepolia testnet
npx hardhat deploy --network sepolia
```

## Hardhat Tasks

```bash
# Create a market
npx hardhat --network sepolia task:create-market \
  --name "ETHGlobal 2026" \
  --projects "ProjectA,ProjectB,ProjectC" \
  --betamount 0.01 \
  --deadline 1735689600

# Place an encrypted bet
npx hardhat --network sepolia task:place-bet \
  --market 0x... \
  --choice 0

# Resolve a market
npx hardhat --network sepolia task:resolve-market \
  --market 0x... \
  --winner 0

# View market info
npx hardhat --network sepolia task:market-info \
  --market 0x...
```

## Tests

```bash
npx hardhat test
```

All tests run against the fhEVM mock environment:

- Factory: market creation, validation, organizer tracking
- Market: encrypted betting, resolution, cancellation, refunds

## Tech Stack

- Solidity 0.8.27 + fhEVM (Zama Protocol)
- Hardhat + TypeChain
- Sepolia testnet deployment

## License

MIT

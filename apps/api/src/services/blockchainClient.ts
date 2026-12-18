import fs from 'node:fs';
import { ethers } from 'ethers';
import type { InvalidActionType, UserRole } from '@mitraloan/shared';
import { config } from '../config.js';

const HARDHAT_MNEMONIC =
  'test test test test test test test test test test test junk';

const ROLE_ENUM: Record<UserRole, number> = {
  BORROWER: 1,
  LENDER: 2,
  ADMIN: 3,
  AUDITOR: 4,
};

interface DeploymentArtifact {
  address: string;
  abi: ethers.InterfaceAbi;
}

export function getHardhatAddressForIndex(index: number): string {
  const mnemonic = ethers.Mnemonic.fromPhrase(HARDHAT_MNEMONIC);
  const wallet = ethers.HDNodeWallet.fromMnemonic(
    mnemonic,
    `m/44'/60'/0'/0/${index}`
  );
  return wallet.address;
}

function getSignerForIndex(
  index: number,
  provider: ethers.JsonRpcProvider
): ethers.HDNodeWallet {
  const mnemonic = ethers.Mnemonic.fromPhrase(HARDHAT_MNEMONIC);
  return ethers.HDNodeWallet.fromMnemonic(
    mnemonic,
    `m/44'/60'/0'/0/${index}`
  ).connect(provider);
}

function loadDeployment(): DeploymentArtifact | null {
  if (!fs.existsSync(config.deploymentFilePath)) {
    return null;
  }
  return JSON.parse(
    fs.readFileSync(config.deploymentFilePath, 'utf8')
  ) as DeploymentArtifact;
}

export interface OnChainReceipt {
  txHash: string;
  blockNumber: number;
  onChainLoanId?: number;
}

function extractRevertData(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;
  const record = err as Record<string, unknown>;
  if (typeof record.data === 'string' && record.data.startsWith('0x')) {
    return record.data;
  }
  if (record.info && typeof record.info === 'object') {
    const info = record.info as Record<string, unknown>;
    if (info.error && typeof info.error === 'object') {
      const inner = info.error as Record<string, unknown>;
      if (typeof inner.data === 'string' && inner.data.startsWith('0x')) {
        return inner.data;
      }
    }
  }
  if (record.error && typeof record.error === 'object') {
    const inner = record.error as Record<string, unknown>;
    if (typeof inner.data === 'string' && inner.data.startsWith('0x')) {
      return inner.data;
    }
  }
  return null;
}

export class BlockchainClient {
  private getProvider(): ethers.JsonRpcProvider {
    return new ethers.JsonRpcProvider(config.hardhatRpcUrl);
  }

  async isReachable(): Promise<boolean> {
    try {
      const provider = this.getProvider();
      await Promise.race([
        provider.getBlockNumber(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('timeout')), 1200)
        ),
      ]);
      return true;
    } catch {
      return false;
    }
  }

  private getContract(accountIndex: number): ethers.Contract | null {
    const deployment = loadDeployment();
    if (!deployment) return null;
    const provider = this.getProvider();
    const signer = getSignerForIndex(accountIndex, provider);
    return new ethers.Contract(deployment.address, deployment.abi, signer);
  }

  async registerParticipant(
    evmAddress: string,
    role: UserRole
  ): Promise<OnChainReceipt | null> {
    const contract = this.getContract(0); // deployer/admin #0
    if (!contract) return null;
    try {
      const tx = await contract.getFunction('registerParticipant')(
        evmAddress,
        ROLE_ENUM[role]
      );
      const receipt = await tx.wait();
      return { txHash: receipt.hash, blockNumber: receipt.blockNumber };
    } catch {
      return null;
    }
  }

  async submitApplication(
    borrowerAccountIndex: number,
    appHash: string,
    requestedAmount: number
  ): Promise<OnChainReceipt | null> {
    const contract = this.getContract(borrowerAccountIndex);
    if (!contract) return null;
    try {
      const tx = await contract.getFunction('submitApplication')(
        appHash,
        BigInt(Math.round(requestedAmount))
      );
      const receipt = await tx.wait();
      let onChainLoanId: number | undefined;
      for (const log of receipt.logs) {
        try {
          const parsed = contract.interface.parseLog(log);
          if (parsed?.name === 'ApplicationSubmitted') {
            onChainLoanId = Number(parsed.args[0]);
          }
        } catch {
          // ignore non-matching logs
        }
      }
      return {
        txHash: receipt.hash,
        blockNumber: receipt.blockNumber,
        onChainLoanId,
      };
    } catch {
      return null;
    }
  }

  async anchorEventHash(
    accountIndex: number,
    onChainLoanId: number,
    eventType: string,
    eventHash: string
  ): Promise<OnChainReceipt | null> {
    const contract = this.getContract(accountIndex);
    if (!contract) return null;
    try {
      const tx = await contract.getFunction('anchorEventHash')(
        BigInt(onChainLoanId),
        eventType,
        eventHash
      );
      const receipt = await tx.wait();
      return { txHash: receipt.hash, blockNumber: receipt.blockNumber };
    } catch {
      return null;
    }
  }

  async approveLoan(
    lenderAccountIndex: number,
    onChainLoanId: number,
    interestAmount: number
  ): Promise<OnChainReceipt | null> {
    const contract = this.getContract(lenderAccountIndex);
    if (!contract) return null;
    try {
      const tx = await contract.getFunction('approveLoan')(
        BigInt(onChainLoanId),
        BigInt(Math.round(interestAmount))
      );
      const receipt = await tx.wait();
      return { txHash: receipt.hash, blockNumber: receipt.blockNumber };
    } catch {
      return null;
    }
  }

  async rejectLoan(
    lenderAccountIndex: number,
    onChainLoanId: number
  ): Promise<OnChainReceipt | null> {
    const contract = this.getContract(lenderAccountIndex);
    if (!contract) return null;
    try {
      const tx = await contract.getFunction('rejectLoan')(BigInt(onChainLoanId));
      const receipt = await tx.wait();
      return { txHash: receipt.hash, blockNumber: receipt.blockNumber };
    } catch {
      return null;
    }
  }

  async disburseLoan(
    lenderAccountIndex: number,
    onChainLoanId: number
  ): Promise<OnChainReceipt | null> {
    const contract = this.getContract(lenderAccountIndex);
    if (!contract) return null;
    try {
      const tx = await contract.getFunction('disburseLoan')(BigInt(onChainLoanId));
      const receipt = await tx.wait();
      return { txHash: receipt.hash, blockNumber: receipt.blockNumber };
    } catch {
      return null;
    }
  }

  async repayLoan(
    borrowerAccountIndex: number,
    onChainLoanId: number,
    amount: number
  ): Promise<OnChainReceipt | null> {
    const contract = this.getContract(borrowerAccountIndex);
    if (!contract) return null;
    try {
      const tx = await contract.getFunction('repayLoan')(
        BigInt(onChainLoanId),
        BigInt(Math.round(amount))
      );
      const receipt = await tx.wait();
      return { txHash: receipt.hash, blockNumber: receipt.blockNumber };
    } catch {
      return null;
    }
  }

  /**
   * Executes a real transaction on Hardhat that intentionally violates Solidity guards,
   * decodes the custom error via `contract.interface.parseError`, and returns structured revert details.
   */
  async simulateInvalidAction(params: {
    action: InvalidActionType;
    onChainLoanId: number;
    borrowerAccountIndex: number;
    lenderAccountIndex: number;
    totalDue: number;
  }): Promise<{ errorName: string; reason: string; txHash: string | null }> {
    const deployment = loadDeployment();
    if (!deployment) {
      throw new Error(
        'Contract deployment artifact missing. Start Hardhat and deploy MitraLoanRegistry first.'
      );
    }

    const actorIndex =
      params.action === 'BORROWER_APPROVE'
        ? params.borrowerAccountIndex
        : params.action === 'DISBURSE_UNAPPROVED'
          ? params.lenderAccountIndex
          : params.borrowerAccountIndex;

    const contract = this.getContract(actorIndex);
    if (!contract) {
      throw new Error('Failed to initialize Hardhat contract signer.');
    }

    try {
      if (params.action === 'BORROWER_APPROVE') {
        const tx = await contract.getFunction('approveLoan')(
          BigInt(params.onChainLoanId),
          1000n,
          { gasLimit: 300000 }
        );
        await tx.wait();
      } else if (params.action === 'DISBURSE_UNAPPROVED') {
        const tx = await contract.getFunction('disburseLoan')(
          BigInt(params.onChainLoanId),
          { gasLimit: 300000 }
        );
        await tx.wait();
      } else if (params.action === 'OVER_REPAY') {
        const overAmount = BigInt(Math.round(params.totalDue) + 50000);
        const tx = await contract.getFunction('repayLoan')(
          BigInt(params.onChainLoanId),
          overAmount,
          { gasLimit: 300000 }
        );
        await tx.wait();
      }
      throw new Error(`Expected EVM revert for ${params.action}, but transaction succeeded.`);
    } catch (err) {
      const revertData = extractRevertData(err);
      if (revertData) {
        const decoded = contract.interface.parseError(revertData);
        if (decoded) {
          return {
            errorName: decoded.name,
            reason: `${decoded.name}(${decoded.args.map((a) => String(a)).join(', ')})`,
            txHash: null,
          };
        }
      }
      const message = err instanceof Error ? err.message : String(err);
      return {
        errorName: 'EvmRevert',
        reason: message,
        txHash: null,
      };
    }
  }
}

export const blockchainClient = new BlockchainClient();

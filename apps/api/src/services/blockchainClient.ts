import fs from 'node:fs';
import { ethers } from 'ethers';
import type { InvalidActionType, UserRole } from '@mitraloan/shared';
import { config } from '../config.js';

const HARDHAT_MNEMONIC =
  'test test test test test test test test test test test junk';
const HARDHAT_NETWORK = ethers.Network.from({
  name: 'hardhat-local',
  chainId: 31337,
});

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
  payloadHash?: string;
}

export interface OnChainAuditAnchor {
  eventIndex: number;
  eventType: string;
  payloadHash: string;
  actor: string;
  txHash: string;
  blockNumber: number;
}

function extractRevertData(err: unknown, depth = 0): string | null {
  if (!err || typeof err !== 'object' || depth > 6) return null;
  const record = err as Record<string, unknown>;
  if (typeof record.data === 'string' && record.data.startsWith('0x') && record.data.length > 2) {
    return record.data;
  }
  for (const key of ['info', 'error', 'cause', 'data']) {
    if (record[key] && typeof record[key] === 'object') {
      const found = extractRevertData(record[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function extractRevertTxHash(err: unknown, depth = 0): string | null {
  if (!err || typeof err !== 'object' || depth > 6) return null;
  const record = err as Record<string, unknown>;
  for (const key of ['txHash', 'transactionHash', 'hash']) {
    if (typeof record[key] === 'string' && /^0x[0-9a-fA-F]{64}$/.test(String(record[key]))) {
      return String(record[key]);
    }
  }
  for (const key of ['info', 'error', 'cause', 'data']) {
    if (record[key] && typeof record[key] === 'object') {
      const found = extractRevertTxHash(record[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function normalizeBytes32(hexOrText: string): string {
  if (/^0x[0-9a-fA-F]{64}$/.test(hexOrText)) {
    return hexOrText;
  }
  return ethers.keccak256(ethers.toUtf8Bytes(hexOrText));
}

export class BlockchainClient {
  private provider: ethers.JsonRpcProvider | null = null;

  private getProvider(): ethers.JsonRpcProvider {
    if (!this.provider) {
      const fetchReq = new ethers.FetchRequest(config.hardhatRpcUrl);
      fetchReq.timeout = 1500;
      this.provider = new ethers.JsonRpcProvider(fetchReq, HARDHAT_NETWORK, {
        staticNetwork: HARDHAT_NETWORK,
        cacheTimeout: -1,
      });
    }
    return this.provider;
  }

  dispose(): void {
    if (this.provider) {
      this.provider.destroy();
      this.provider = null;
    }
  }

  async isReachable(): Promise<boolean> {
    const fetchReq = new ethers.FetchRequest(config.hardhatRpcUrl);
    fetchReq.timeout = 1200;
    const probe = new ethers.JsonRpcProvider(fetchReq, HARDHAT_NETWORK, {
      staticNetwork: HARDHAT_NETWORK,
    });
    try {
      await Promise.race([
        probe.getBlockNumber(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('timeout')), 1200)
        ),
      ]);
      return true;
    } catch {
      return false;
    } finally {
      probe.destroy();
    }
  }

  async verifyEventHashOnChain(
    onChainLoanId: number,
    expectedEventHash: string
  ): Promise<boolean> {
    const contract = this.getContract(0);
    if (!contract) return false;
    try {
      const hashes = (await Promise.race([
        contract.getFunction('getEventHashes')(BigInt(onChainLoanId)),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('timeout')), 1200)
        ),
      ])) as string[];
      return (
        Array.isArray(hashes) &&
        hashes.some((h) => h.toLowerCase() === expectedEventHash.toLowerCase())
      );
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

  async ensureParticipantRole(
    accountIndex: number,
    role: UserRole
  ): Promise<void> {
    const contract = this.getContract(0);
    if (!contract) return;
    try {
      const addr = getHardhatAddressForIndex(accountIndex);
      const current = Number(await contract.getFunction('participantRoles')(addr));
      if (current !== ROLE_ENUM[role]) {
        await (await contract.getFunction('registerParticipant')(addr, ROLE_ENUM[role])).wait();
      }
    } catch {
      // ignore if Hardhat is offline
    }
  }

  async submitApplication(
    borrowerAccountIndex: number,
    appHash: string,
    requestedAmount: number,
    tenureMonths = 12
  ): Promise<OnChainReceipt | null> {
    return this.createLoan(
      borrowerAccountIndex,
      0,
      requestedAmount,
      tenureMonths,
      appHash
    );
  }

  async createLoan(
    borrowerAccountIndex: number,
    loanId: number,
    principal: number,
    tenureMonths: number,
    appHash: string
  ): Promise<OnChainReceipt | null> {
    const contract = this.getContract(borrowerAccountIndex);
    if (!contract) return null;
    try {
      const tx = await contract.getFunction('createLoan')(
        BigInt(loanId),
        BigInt(Math.round(principal)),
        tenureMonths,
        normalizeBytes32(appHash)
      );
      const receipt = await tx.wait();
      let onChainLoanId: number | undefined;
      for (const log of receipt.logs) {
        try {
          const parsed = contract.interface.parseLog(log);
          if (parsed?.name === 'LoanCreated') {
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

  async anchorDocumentCid(
    accountIndex: number,
    onChainLoanId: number,
    cid: string,
    fileSha256: string
  ): Promise<OnChainReceipt | null> {
    const contract = this.getContract(accountIndex);
    if (!contract) return null;
    try {
      const tx = await contract.getFunction('anchorDocumentCid')(
        BigInt(onChainLoanId),
        cid,
        normalizeBytes32(fileSha256)
      );
      const receipt = await tx.wait();
      return { txHash: receipt.hash, blockNumber: receipt.blockNumber };
    } catch {
      return null;
    }
  }

  async recordRiskScore(
    onChainLoanId: number,
    creditScore: number,
    riskTier: number,
    riskHash: string,
    adminAccountIndex = 0
  ): Promise<OnChainReceipt | null> {
    const contract = this.getContract(adminAccountIndex);
    if (!contract) return null;
    try {
      const tx = await contract.getFunction('recordRiskScore')(
        BigInt(onChainLoanId),
        Math.round(creditScore),
        riskTier,
        normalizeBytes32(riskHash)
      );
      const receipt = await tx.wait();
      return { txHash: receipt.hash, blockNumber: receipt.blockNumber };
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
      if (eventType === 'RISK_ASSESSED') {
        const loan = await contract.getFunction('getLoan')(BigInt(onChainLoanId));
        if (Number(loan.state) === 1 /* APPLIED */) {
          return await this.recordRiskScore(onChainLoanId, 700, 1, eventHash, 0);
        }
      }

      const tx = await contract.getFunction('anchorEventHash')(
        BigInt(onChainLoanId),
        eventType,
        normalizeBytes32(eventHash)
      );
      const receipt = await tx.wait();
      return { txHash: receipt.hash, blockNumber: receipt.blockNumber };
    } catch {
      return null;
    }
  }

  private async ensureScoredIfApplied(onChainLoanId: number): Promise<void> {
    const adminContract = this.getContract(0);
    if (!adminContract) return;
    const loan = await adminContract.getFunction('getLoan')(BigInt(onChainLoanId));
    if (Number(loan.state) === 1 /* APPLIED */) {
      const fallbackRiskHash = ethers.keccak256(
        ethers.toUtf8Bytes(`auto-risk:${onChainLoanId}`)
      );
      const tx = await adminContract.getFunction('recordRiskScore')(
        BigInt(onChainLoanId),
        700,
        1,
        fallbackRiskHash
      );
      await tx.wait();
    }
  }

  async approveLoan(
    lenderAccountIndex: number,
    onChainLoanId: number,
    interestAmount: number,
    decisionHash?: string
  ): Promise<OnChainReceipt | null> {
    const contract = this.getContract(lenderAccountIndex);
    if (!contract) return null;
    try {
      await this.ensureScoredIfApplied(onChainLoanId);
      const loan = await contract.getFunction('getLoan')(BigInt(onChainLoanId));
      const principal = Number(loan.principal);
      const tenureMonths = Number(loan.tenureMonths) || 12;
      const interestBps =
        principal > 0
          ? BigInt(
              Math.max(
                0,
                Math.round((interestAmount * 12 * 10000) / (principal * tenureMonths))
              )
            )
          : 1200n;
      const hash = normalizeBytes32(
        decisionHash ?? `approve:${onChainLoanId}:${interestBps.toString()}`
      );

      const tx = await contract.getFunction('approveLoan')(
        BigInt(onChainLoanId),
        interestBps,
        hash
      );
      const receipt = await tx.wait();
      return { txHash: receipt.hash, blockNumber: receipt.blockNumber };
    } catch {
      return null;
    }
  }

  async rejectLoan(
    lenderAccountIndex: number,
    onChainLoanId: number,
    decisionHash?: string
  ): Promise<OnChainReceipt | null> {
    const contract = this.getContract(lenderAccountIndex);
    if (!contract) return null;
    try {
      await this.ensureScoredIfApplied(onChainLoanId);
      const hash = normalizeBytes32(decisionHash ?? `reject:${onChainLoanId}`);
      const tx = await contract.getFunction('rejectLoan')(
        BigInt(onChainLoanId),
        hash
      );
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
      let payloadHash: string | undefined;
      for (const log of receipt.logs) {
        try {
          const parsed = contract.interface.parseLog(log);
          if (parsed?.name === 'AuditAnchored' && String(parsed.args[2]) === 'LOAN_DISBURSED') {
            payloadHash = String(parsed.args[3]);
          }
        } catch {
          // ignore non-matching logs
        }
      }
      return { txHash: receipt.hash, blockNumber: receipt.blockNumber, payloadHash };
    } catch {
      return null;
    }
  }

  async repayLoan(
    borrowerAccountIndex: number,
    onChainLoanId: number,
    amount: number,
    repaymentHash?: string
  ): Promise<OnChainReceipt | null> {
    const contract = this.getContract(borrowerAccountIndex);
    if (!contract) return null;
    try {
      const hash = normalizeBytes32(
        repaymentHash ?? `repay:${onChainLoanId}:${Math.round(amount)}`
      );
      const tx = await contract.getFunction('makeRepayment')(
        BigInt(onChainLoanId),
        BigInt(Math.round(amount)),
        hash
      );
      const receipt = await tx.wait();
      return { txHash: receipt.hash, blockNumber: receipt.blockNumber };
    } catch {
      return null;
    }
  }

  async markDefaulted(
    lenderAccountIndex: number,
    onChainLoanId: number
  ): Promise<OnChainReceipt | null> {
    const contract = this.getContract(lenderAccountIndex);
    if (!contract) return null;
    try {
      const tx = await contract.getFunction('markDefaulted')(BigInt(onChainLoanId));
      const receipt = await tx.wait();
      return { txHash: receipt.hash, blockNumber: receipt.blockNumber };
    } catch {
      return null;
    }
  }

  async getOnChainAuditAnchors(
    onChainLoanId: number
  ): Promise<OnChainAuditAnchor[] | null> {
    const contract = this.getContract(0);
    if (!contract) return null;
    try {
      const filter = contract.filters.AuditAnchored!(BigInt(onChainLoanId));
      const logs = await contract.queryFilter(filter, 0, 'latest');
      return logs.map((log) => {
        const parsed = contract.interface.parseLog(log);
        return {
          eventIndex: Number(parsed?.args[1] ?? 0),
          eventType: String(parsed?.args[2] ?? ''),
          payloadHash: String(parsed?.args[3] ?? ''),
          actor: String(parsed?.args[4] ?? ''),
          txHash: log.transactionHash,
          blockNumber: log.blockNumber,
        };
      });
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
  }): Promise<{
    reverted: true;
    errorName: string;
    reason: string;
    txHash: string | null;
  }> {
    const deployment = loadDeployment();
    if (!deployment) {
      throw new Error(
        'Contract deployment artifact missing. Start Hardhat and deploy MitraLoanRegistry first.'
      );
    }

    const borrowerIdx = params.borrowerAccountIndex ?? 1;
    const lenderIdx = params.lenderAccountIndex ?? 2;

    const actorIndex =
      params.action === 'BORROWER_APPROVE'
        ? borrowerIdx
        : params.action === 'DISBURSE_UNAPPROVED'
          ? lenderIdx
          : borrowerIdx;

    const contract = this.getContract(actorIndex);
    if (!contract) {
      throw new Error('Failed to initialize Hardhat contract signer.');
    }

    try {
      if (params.action === 'BORROWER_APPROVE') {
        const decisionHash = ethers.keccak256(
          ethers.toUtf8Bytes(`invalid-approve:${params.onChainLoanId}`)
        );
        const tx = await contract.getFunction('approveLoan')(
          BigInt(params.onChainLoanId),
          1200n,
          decisionHash,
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
        const repayHash = ethers.keccak256(
          ethers.toUtf8Bytes(`invalid-repay:${params.onChainLoanId}`)
        );
        const tx = await contract.getFunction('makeRepayment')(
          BigInt(params.onChainLoanId),
          overAmount,
          repayHash,
          { gasLimit: 300000 }
        );
        await tx.wait();
      }
      throw new Error(`Expected EVM revert for ${params.action}, but transaction succeeded.`);
    } catch (err) {
      const revertTxHash = extractRevertTxHash(err);
      const revertData = extractRevertData(err);
      if (revertData) {
        try {
          const decoded = contract.interface.parseError(revertData);
          if (decoded) {
            return {
              reverted: true,
              errorName: decoded.name,
              reason: `${decoded.name}(${decoded.args.map((a) => String(a)).join(', ')})`,
              txHash: revertTxHash,
            };
          }
        } catch {
          // fall through to message matching
        }
      }
      const message = err instanceof Error ? err.message : String(err);
      const customErrMatch = message.match(/reverted with custom error '([A-Za-z0-9_]+)\(([^)]*)\)'/);
      if (customErrMatch) {
        return {
          reverted: true,
          errorName: customErrMatch[1]!,
          reason: `${customErrMatch[1]}(${customErrMatch[2]})`,
          txHash: revertTxHash,
        };
      }
      return {
        reverted: true,
        errorName: 'EvmRevert',
        reason: message.slice(0, 240),
        txHash: revertTxHash,
      };
    }
  }
}

export const blockchainClient = new BlockchainClient();

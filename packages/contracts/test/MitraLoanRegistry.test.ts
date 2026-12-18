import { expect } from "chai";
import { ethers } from "hardhat";

declare function describe(title: string, fn: () => void): void;
declare function it(title: string, fn: () => Promise<void> | void): void;

type TxResponse = Promise<{ wait(): Promise<unknown> }>;
type DeployedContract = Awaited<
  ReturnType<Awaited<ReturnType<typeof ethers.getContractFactory>>["deploy"]>
>;

interface MitraLoanContractMethods {
  connect(signer: unknown): MitraLoanContract;
  registerParticipant(participant: string, role: number): TxResponse;
  createLoan(
    loanId: number,
    principal: number,
    tenureMonths: number,
    appHash: string
  ): TxResponse;
  anchorDocumentCid(loanId: number, cid: string, fileSha256: string): TxResponse;
  recordRiskScore(
    loanId: number,
    creditScore: number,
    riskTier: number,
    riskHash: string
  ): TxResponse;
  approveLoan(
    loanId: number,
    interestBps: number,
    decisionHash: string
  ): TxResponse;
  rejectLoan(loanId: number, decisionHash: string): TxResponse;
  disburseLoan(loanId: number): TxResponse;
  makeRepayment(
    loanId: number,
    amount: number,
    repaymentHash: string
  ): TxResponse;
  markDefaulted(loanId: number): TxResponse;
  getLoan(loanId: number): Promise<{
    state: bigint;
    creditScore: bigint;
    agreementSha256: string;
    interestAmount: bigint;
    totalDue: bigint;
    totalRepaid: bigint;
    decisionHash: string;
  }>;
  getEventHashes(loanId: number): Promise<string[]>;
  lastEventHash(loanId: number): Promise<string>;
  participantRoles(participant: string): Promise<bigint>;
}

type MitraLoanContract = Omit<DeployedContract, "connect"> &
  MitraLoanContractMethods;

describe("MitraLoanRegistry", function () {
  async function deployFixture() {
    const signers = await ethers.getSigners();
    const admin = signers[0]!;
    const borrower = signers[1]!;
    const lender = signers[2]!;
    const auditor = signers[3]!;
    const outsider = signers[4]!;

    const Registry = await ethers.getContractFactory("MitraLoanRegistry");
    const deployed = await Registry.deploy();
    await deployed.waitForDeployment();
    const registry = deployed as unknown as MitraLoanContract;

    await registry.connect(admin).registerParticipant(borrower.address, 1); // BORROWER
    await registry.connect(admin).registerParticipant(lender.address, 2); // LENDER
    await registry.connect(admin).registerParticipant(auditor.address, 4); // AUDITOR

    return { registry, admin, borrower, lender, auditor, outsider };
  }

  // --- 5 VALID LIFECYCLE & RULE TESTS ---

  it("1. [VALID] executes full happy-path lifecycle from APPLIED -> SCORED -> APPROVED -> DISBURSED -> ACTIVE_REPAYMENT -> REPAID", async function () {
    const { registry, admin, borrower, lender } = await deployFixture();
    const appHash = ethers.keccak256(ethers.toUtf8Bytes("app-happy-path"));
    const docHash = ethers.keccak256(ethers.toUtf8Bytes("doc-sha256"));
    const riskHash = ethers.keccak256(ethers.toUtf8Bytes("risk-score-810"));
    const decisionHash = ethers.keccak256(ethers.toUtf8Bytes("approved-1200bps"));
    const repayHash1 = ethers.keccak256(ethers.toUtf8Bytes("repay-1"));
    const repayHash2 = ethers.keccak256(ethers.toUtf8Bytes("repay-2"));

    await registry.connect(borrower).createLoan(0, 100000, 12, appHash);
    let loan = await registry.getLoan(1);
    expect(loan.state).to.equal(1n); // APPLIED

    await registry.connect(borrower).anchorDocumentCid(1, "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku", docHash);
    loan = await registry.getLoan(1);
    expect(loan.agreementSha256).to.equal(docHash);

    await registry.connect(admin).recordRiskScore(1, 810, 0, riskHash);
    loan = await registry.getLoan(1);
    expect(loan.state).to.equal(2n); // SCORED
    expect(loan.creditScore).to.equal(810n);

    await registry.connect(lender).approveLoan(1, 1200, decisionHash);
    loan = await registry.getLoan(1);
    expect(loan.state).to.equal(3n); // APPROVED
    expect(loan.totalDue).to.equal(112000n);

    await registry.connect(lender).disburseLoan(1);
    loan = await registry.getLoan(1);
    expect(loan.state).to.equal(5n); // DISBURSED

    await registry.connect(borrower).makeRepayment(1, 50000, repayHash1);
    loan = await registry.getLoan(1);
    expect(loan.state).to.equal(6n); // ACTIVE_REPAYMENT
    expect(loan.totalRepaid).to.equal(50000n);

    await registry.connect(borrower).makeRepayment(1, 62000, repayHash2);
    loan = await registry.getLoan(1);
    expect(loan.state).to.equal(7n); // REPAID
    expect(loan.totalRepaid).to.equal(112000n);
  });

  it("2. [VALID] transitions SCORED loan to REJECTED on lender rejection", async function () {
    const { registry, admin, borrower, lender } = await deployFixture();
    const appHash = ethers.keccak256(ethers.toUtf8Bytes("app-reject"));
    const riskHash = ethers.keccak256(ethers.toUtf8Bytes("risk-high"));
    const rejectHash = ethers.keccak256(ethers.toUtf8Bytes("reject-reason"));

    await registry.connect(borrower).createLoan(10, 50000, 6, appHash);
    await registry.connect(admin).recordRiskScore(10, 460, 2, riskHash);
    await expect(registry.connect(lender).rejectLoan(10, rejectHash))
      .to.emit(registry, "LoanRejected")
      .withArgs(10n, lender.address, rejectHash);

    const loan = await registry.getLoan(10);
    expect(loan.state).to.equal(4n); // REJECTED
    expect(loan.decisionHash).to.equal(rejectHash);
  });

  it("3. [VALID] computes exact simple-interest totalDue math and supports markDefaulted", async function () {
    const { registry, admin, borrower, lender } = await deployFixture();
    const appHash = ethers.keccak256(ethers.toUtf8Bytes("app-interest-default"));
    const riskHash = ethers.keccak256(ethers.toUtf8Bytes("risk-med"));
    const decisionHash = ethers.keccak256(ethers.toUtf8Bytes("approve-1400bps"));
    const repayHash = ethers.keccak256(ethers.toUtf8Bytes("partial-repay"));

    // 120000 * 1400 bps * 18 months / (12 * 10000) = 25200 -> totalDue = 145200
    await registry.connect(borrower).createLoan(0, 120000, 18, appHash);
    await registry.connect(admin).recordRiskScore(1, 680, 1, riskHash);
    await registry.connect(lender).approveLoan(1, 1400, decisionHash);

    let loan = await registry.getLoan(1);
    expect(loan.interestAmount).to.equal(25200n);
    expect(loan.totalDue).to.equal(145200n);

    await registry.connect(lender).disburseLoan(1);
    await registry.connect(borrower).makeRepayment(1, 20000, repayHash);
    await expect(registry.connect(lender).markDefaulted(1))
      .to.emit(registry, "LoanDefaulted")
      .withArgs(1n, lender.address);

    loan = await registry.getLoan(1);
    expect(loan.state).to.equal(8n); // DEFAULTED
  });

  it("4. [VALID] emits AuditAnchored events and updates lastEventHash sequentially", async function () {
    const { registry, admin, borrower } = await deployFixture();
    const appHash = ethers.keccak256(ethers.toUtf8Bytes("app-audit"));
    const riskHash = ethers.keccak256(ethers.toUtf8Bytes("risk-audit"));

    await expect(registry.connect(borrower).createLoan(0, 25000, 6, appHash))
      .to.emit(registry, "AuditAnchored")
      .withArgs(1n, 0n, "APPLICATION_SUBMITTED", appHash, borrower.address);

    expect(await registry.lastEventHash(1)).to.equal(appHash);

    await expect(registry.connect(admin).recordRiskScore(1, 740, 0, riskHash))
      .to.emit(registry, "AuditAnchored")
      .withArgs(1n, 1n, "RISK_ASSESSED", riskHash, admin.address);

    expect(await registry.lastEventHash(1)).to.equal(riskHash);
    const hashes = await registry.getEventHashes(1);
    expect(hashes).to.deep.equal([appHash, riskHash]);
  });

  it("5. [VALID] enforces registerParticipant role assignment by admin only", async function () {
    const { registry, admin, outsider, borrower } = await deployFixture();

    await expect(registry.connect(admin).registerParticipant(outsider.address, 2))
      .to.emit(registry, "ParticipantRegistered")
      .withArgs(outsider.address, 2);

    expect(await registry.participantRoles(outsider.address)).to.equal(2n);

    await expect(registry.connect(borrower).registerParticipant(outsider.address, 3))
      .to.be.revertedWithCustomError(registry, "UnauthorizedRole");
  });

  // --- 6 INVALID / REVERTED GUARDRAIL TESTS ---

  it("6. [REVERT] blocks disburseLoan on unapproved APPLIED/SCORED loan with InvalidLoanState", async function () {
    const { registry, admin, borrower, lender } = await deployFixture();
    const appHash = ethers.keccak256(ethers.toUtf8Bytes("app-unapproved"));
    const riskHash = ethers.keccak256(ethers.toUtf8Bytes("risk-unapproved"));

    await registry.connect(borrower).createLoan(0, 40000, 6, appHash);
    await expect(registry.connect(lender).disburseLoan(1))
      .to.be.revertedWithCustomError(registry, "InvalidLoanState");

    await registry.connect(admin).recordRiskScore(1, 700, 1, riskHash);
    await expect(registry.connect(lender).disburseLoan(1))
      .to.be.revertedWithCustomError(registry, "InvalidLoanState");
  });

  it("7. [REVERT] blocks disburseLoan on a REJECTED loan with InvalidLoanState", async function () {
    const { registry, admin, borrower, lender } = await deployFixture();
    const appHash = ethers.keccak256(ethers.toUtf8Bytes("app-rejected-disburse"));
    const riskHash = ethers.keccak256(ethers.toUtf8Bytes("risk-rejected"));
    const rejectHash = ethers.keccak256(ethers.toUtf8Bytes("reject"));

    await registry.connect(borrower).createLoan(0, 30000, 6, appHash);
    await registry.connect(admin).recordRiskScore(1, 420, 2, riskHash);
    await registry.connect(lender).rejectLoan(1, rejectHash);

    await expect(registry.connect(lender).disburseLoan(1))
      .to.be.revertedWithCustomError(registry, "InvalidLoanState");
  });

  it("8. [REVERT] blocks makeRepayment before disburseLoan with InvalidLoanState", async function () {
    const { registry, admin, borrower, lender } = await deployFixture();
    const appHash = ethers.keccak256(ethers.toUtf8Bytes("app-repay-early"));
    const riskHash = ethers.keccak256(ethers.toUtf8Bytes("risk-early"));
    const decisionHash = ethers.keccak256(ethers.toUtf8Bytes("approve-early"));
    const repayHash = ethers.keccak256(ethers.toUtf8Bytes("repay-early"));

    await registry.connect(borrower).createLoan(0, 50000, 12, appHash);
    await registry.connect(admin).recordRiskScore(1, 760, 0, riskHash);
    await registry.connect(lender).approveLoan(1, 1000, decisionHash);

    await expect(registry.connect(borrower).makeRepayment(1, 10000, repayHash))
      .to.be.revertedWithCustomError(registry, "InvalidLoanState");
  });

  it("9. [REVERT] blocks repayment exceeding remaining balance with OverRepayment", async function () {
    const { registry, admin, borrower, lender } = await deployFixture();
    const appHash = ethers.keccak256(ethers.toUtf8Bytes("app-overpay"));
    const riskHash = ethers.keccak256(ethers.toUtf8Bytes("risk-overpay"));
    const decisionHash = ethers.keccak256(ethers.toUtf8Bytes("approve-overpay"));
    const repayHash = ethers.keccak256(ethers.toUtf8Bytes("repay-overpay"));

    await registry.connect(borrower).createLoan(0, 50000, 12, appHash);
    await registry.connect(admin).recordRiskScore(1, 780, 0, riskHash);
    await registry.connect(lender).approveLoan(1, 1200, decisionHash); // totalDue = 56000
    await registry.connect(lender).disburseLoan(1);

    await expect(registry.connect(borrower).makeRepayment(1, 60000, repayHash))
      .to.be.revertedWithCustomError(registry, "OverRepayment");
  });

  it("10. [REVERT] blocks borrower calling approveLoan with UnauthorizedRole", async function () {
    const { registry, admin, borrower } = await deployFixture();
    const appHash = ethers.keccak256(ethers.toUtf8Bytes("app-unauth-approve"));
    const riskHash = ethers.keccak256(ethers.toUtf8Bytes("risk-unauth-approve"));
    const decisionHash = ethers.keccak256(ethers.toUtf8Bytes("forged-approve"));

    await registry.connect(borrower).createLoan(0, 50000, 12, appHash);
    await registry.connect(admin).recordRiskScore(1, 750, 0, riskHash);

    await expect(registry.connect(borrower).approveLoan(1, 1000, decisionHash))
      .to.be.revertedWithCustomError(registry, "UnauthorizedRole");
  });

  it("11. [REVERT] blocks zero principal/tenure (ZeroAmount) and duplicate loanId (LoanAlreadyExists)", async function () {
    const { registry, borrower } = await deployFixture();
    const appHash = ethers.keccak256(ethers.toUtf8Bytes("app-dup"));

    await expect(registry.connect(borrower).createLoan(0, 0, 12, appHash))
      .to.be.revertedWithCustomError(registry, "ZeroAmount");

    await expect(registry.connect(borrower).createLoan(0, 50000, 0, appHash))
      .to.be.revertedWithCustomError(registry, "ZeroAmount");

    await registry.connect(borrower).createLoan(77, 50000, 12, appHash);

    await expect(registry.connect(borrower).createLoan(77, 60000, 12, appHash))
      .to.be.revertedWithCustomError(registry, "LoanAlreadyExists");
  });
});

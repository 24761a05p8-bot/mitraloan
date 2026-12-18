import { expect } from "chai";
import { ethers } from "hardhat";

describe("MitraLoanRegistry", function () {
  it("registers participants, executes lifecycle, and enforces custom error reverts", async function () {
    const [admin, borrower, lender, auditor] = await ethers.getSigners();
    const Registry = await ethers.getContractFactory("MitraLoanRegistry");
    const registry = await Registry.deploy();
    await registry.waitForDeployment();

    await registry.connect(admin).registerParticipant(borrower.address, 1); // BORROWER
    await registry.connect(admin).registerParticipant(lender.address, 2); // LENDER
    await registry.connect(admin).registerParticipant(auditor.address, 4); // AUDITOR

    const appHash = ethers.keccak256(ethers.toUtf8Bytes("canonical-app-1"));
    const tx = await registry.connect(borrower).submitApplication(appHash, 50000);
    await tx.wait();

    // 1. BORROWER_APPROVE -> UnauthorizedRole
    await expect(registry.connect(borrower).approveLoan(1, 5000))
      .to.be.revertedWithCustomError(registry, "UnauthorizedRole");

    // 2. DISBURSE_UNAPPROVED -> InvalidLoanState
    await expect(registry.connect(lender).disburseLoan(1))
      .to.be.revertedWithCustomError(registry, "InvalidLoanState");

    // Approve & disburse
    await registry.connect(lender).approveLoan(1, 5000);
    await registry.connect(lender).disburseLoan(1);

    // 3. OVER_REPAY -> OverRepayment
    await expect(registry.connect(borrower).repayLoan(1, 60000))
      .to.be.revertedWithCustomError(registry, "OverRepayment");

    // Exact repay succeeds
    await registry.connect(borrower).repayLoan(1, 55000);
    const loan = await registry.getLoan(1);
    expect(loan.totalRepaid).to.equal(55000n);
    expect(loan.state).to.equal(5n); // REPAID
  });
});

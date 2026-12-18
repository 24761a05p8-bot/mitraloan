import crypto from 'node:crypto';
import type {
  DemoUser,
  LoanApplication,
  LoanProduct,
  RiskAssessment,
  UserRole,
} from '@mitraloan/shared';
import { execSql, getDb, queryOne } from '../apps/api/src/db/sqlite.js';
import {
  insertAuditEvent,
  insertTransaction,
} from '../apps/api/src/db/repositories.js';
import {
  blockchainClient,
  getHardhatAddressForIndex,
} from '../apps/api/src/services/blockchainClient.js';
import {
  computeGenericEventHash,
  computeImmutableApplicationHash,
} from '../apps/api/src/services/canonicalHash.js';
import { issueVerifiableCredential } from '../apps/api/src/services/vcService.js';

interface SeedUserSpec {
  id: string;
  name: string;
  fullName: string;
  role: UserRole;
  phoneNumber: string;
  email: string;
  username: string;
  accountCode: string;
  maskedPan: string;
  syntheticPanRef: string;
  hardhatAccountIndex: number;
}

const SEED_USERS: SeedUserSpec[] = [
  {
    id: 'usr_seed_borrower',
    name: 'Aarav Sharma',
    fullName: 'Aarav Sharma',
    role: 'BORROWER',
    phoneNumber: '9000000001',
    email: 'aarav.sharma@mitraloan.in',
    username: 'aarav.sharma',
    accountCode: 'ML-000001',
    maskedPan: 'XXXXX1001K',
    syntheticPanRef: 'XXXXX1001K',
    hardhatAccountIndex: 0,
  },
  {
    id: 'usr_seed_lender',
    name: 'Priya Nair',
    fullName: 'Priya Nair',
    role: 'LENDER',
    phoneNumber: '9000000002',
    email: 'priya.nair@mitraloan.in',
    username: 'priya.nair',
    accountCode: 'ML-000002',
    maskedPan: 'XXXXX1002K',
    syntheticPanRef: 'XXXXX1002K',
    hardhatAccountIndex: 1,
  },
  {
    id: 'usr_seed_admin',
    name: 'Vikram Deshmukh',
    fullName: 'Vikram Deshmukh',
    role: 'ADMIN',
    phoneNumber: '9000000003',
    email: 'vikram.deshmukh@mitraloan.in',
    username: 'vikram.deshmukh',
    accountCode: 'ML-000003',
    maskedPan: 'XXXXX1003K',
    syntheticPanRef: 'XXXXX1003K',
    hardhatAccountIndex: 2,
  },
  {
    id: 'usr_seed_auditor',
    name: 'Ananya Iyer',
    fullName: 'Ananya Iyer',
    role: 'AUDITOR',
    phoneNumber: '9000000004',
    email: 'ananya.iyer@mitraloan.in',
    username: 'ananya.iyer',
    accountCode: 'ML-000004',
    maskedPan: 'XXXXX1004K',
    syntheticPanRef: 'XXXXX1004K',
    hardhatAccountIndex: 3,
  },
];

const SEED_PRODUCTS: LoanProduct[] = [
  {
    id: 'prod_kirana',
    name: 'Kirana Working Capital',
    description: 'Short-term inventory & UPI cashflow working capital for neighborhood retailers.',
    minAmount: 10000,
    maxAmount: 250000,
    annualInterestRateBps: 1200,
    minTenureMonths: 3,
    maxTenureMonths: 24,
    active: true,
  },
  {
    id: 'prod_equipment',
    name: 'Micro-Enterprise Equipment Loan',
    description: 'Asset-backed financing for tailoring, cold-storage, and POS hardware upgrades.',
    minAmount: 25000,
    maxAmount: 500000,
    annualInterestRateBps: 1400,
    minTenureMonths: 6,
    maxTenureMonths: 36,
    active: true,
  },
  {
    id: 'prod_agri',
    name: 'Agri-Input Seasonal Credit',
    description: 'Low-APR seasonal credit for seeds, drip irrigation, and FPO supply inputs.',
    minAmount: 15000,
    maxAmount: 150000,
    annualInterestRateBps: 950,
    minTenureMonths: 3,
    maxTenureMonths: 12,
    active: true,
  },
];

async function main() {
  const db = await getDb();
  const now = new Date().toISOString();

  // 1. Seed 4 primary accounts
  const seededUsers: DemoUser[] = [];
  for (const spec of SEED_USERS) {
    const evmAddress = getHardhatAddressForIndex(spec.hardhatAccountIndex);
    const did = `did:mitraloan:${spec.role.toLowerCase()}:${spec.phoneNumber}`;
    const vc = issueVerifiableCredential({
      did,
      role: spec.role,
      phoneNumber: spec.phoneNumber,
      kycStatus: 'VERIFIED',
      syntheticPanRef: spec.syntheticPanRef,
      evmAddress,
    });

    const user: DemoUser = {
      id: spec.id,
      name: spec.name,
      fullName: spec.fullName,
      role: spec.role,
      phoneNumber: spec.phoneNumber,
      email: spec.email,
      username: spec.username,
      accountCode: spec.accountCode,
      accountStatus: 'ACTIVE',
      maskedPan: spec.maskedPan,
      mobileVerified: true,
      panVerified: true,
      kycStatus: 'VERIFIED',
      syntheticPanRef: spec.syntheticPanRef,
      did,
      evmAddress,
      hardhatAccountIndex: spec.hardhatAccountIndex,
      vc,
      createdAt: now,
      updatedAt: now,
    };
    seededUsers.push(user);

    const existing = queryOne(db, 'SELECT id FROM users WHERE phone_number = ?', [spec.phoneNumber]);
    if (!existing) {
      execSql(
        db,
        `INSERT INTO users (
           id, name, role, phone_number, kyc_status, synthetic_pan_ref, did, evm_address,
           hardhat_account_index, vc_json, full_name, email, username, masked_pan,
           account_code, account_status, mobile_verified, pan_verified, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          user.id,
          user.name,
          user.role,
          user.phoneNumber,
          user.kycStatus,
          user.syntheticPanRef,
          user.did,
          user.evmAddress,
          user.hardhatAccountIndex,
          JSON.stringify(user.vc),
          spec.fullName,
          spec.email,
          spec.username,
          spec.maskedPan,
          spec.accountCode,
          'ACTIVE',
          1,
          1,
          user.createdAt,
          user.updatedAt,
        ]
      );
      await blockchainClient.registerParticipant(user.evmAddress, user.role);
    } else {
      execSql(
        db,
        `UPDATE users
         SET name = ?,
             full_name = ?,
             email = ?,
             username = ?,
             masked_pan = ?,
             synthetic_pan_ref = ?,
             account_code = ?,
             account_status = COALESCE(account_status, 'ACTIVE'),
             mobile_verified = 1,
             pan_verified = 1,
             kyc_status = 'VERIFIED',
             vc_json = ?,
             updated_at = ?
         WHERE phone_number = ?`,
        [
          spec.name,
          spec.fullName,
          spec.email,
          spec.username,
          spec.maskedPan,
          spec.syntheticPanRef,
          spec.accountCode,
          JSON.stringify(user.vc),
          now,
          spec.phoneNumber,
        ]
      );
    }
  }

  // 2. Seed 3 loan products
  for (const p of SEED_PRODUCTS) {
    execSql(
      db,
      `INSERT INTO loan_products (id, name, description, min_amount, max_amount, annual_interest_rate_bps, min_tenure_months, max_tenure_months, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         description = excluded.description,
         min_amount = excluded.min_amount,
         max_amount = excluded.max_amount,
         annual_interest_rate_bps = excluded.annual_interest_rate_bps`,
      [
        p.id,
        p.name,
        p.description,
        p.minAmount,
        p.maxAmount,
        p.annualInterestRateBps,
        p.minTenureMonths,
        p.maxTenureMonths,
        p.active ? 1 : 0,
      ]
    );
  }

  // 3. Seed 2 sample loans (if not already present)
  const borrower = seededUsers[0]!;
  const lender = seededUsers[1]!;

  const sampleLoans: Array<{
    loan: Omit<LoanApplication, 'applicationHash'>;
    risk: Omit<RiskAssessment, 'assessmentHash'>;
  }> = [
    {
      loan: {
        id: 'loan_001',
        onChainLoanId: null,
        borrowerId: borrower.id,
        borrowerDid: borrower.did,
        borrowerEvmAddress: borrower.evmAddress,
        lenderId: lender.id,
        productId: 'prod_kirana',
        purpose: 'Festive inventory restock & digital POS upgrade',
        monthlyIncome: 82000,
        monthlyExpenses: 34000,
        existingDebtObligations: 6000,
        requestedAmount: 50000,
        tenureMonths: 6,
        businessVintageMonths: 42,
        avgMonthlyDigitalTxnVolume: 61000,
        pastOnTimeRepaymentRatio: 0.96,
        status: 'REPAYING',
        disbursedAmount: 50000,
        interestAmount: 3000,
        totalDue: 53000,
        totalRepaid: 10000,
        createdAt: now,
        updatedAt: now,
      },
      risk: {
        id: 'risk_001',
        loanId: 'loan_001',
        modelVersion: '1.0.0',
        pdScore: 0.14,
        creditScore: 816,
        riskTier: 'LOW',
        anomalyFlag: false,
        topDrivers: [
          {
            feature: 'pastOnTimeRepaymentRatio',
            label: 'Past On-Time Repayment Ratio',
            impact: -0.34,
            direction: 'DECREASES_RISK',
            value: 0.96,
          },
        ],
        explanationSummary: 'Risk tier LOW (PD 0.14, score 816). Strong on-time repayment history.',
        assessedAt: now,
      },
    },
    {
      loan: {
        id: 'loan_002',
        onChainLoanId: null,
        borrowerId: borrower.id,
        borrowerDid: borrower.did,
        borrowerEvmAddress: borrower.evmAddress,
        lenderId: null,
        productId: 'prod_equipment',
        purpose: 'Solar cold-storage unit for dairy & produce',
        monthlyIncome: 68000,
        monthlyExpenses: 38000,
        existingDebtObligations: 11000,
        requestedAmount: 120000,
        tenureMonths: 12,
        businessVintageMonths: 24,
        avgMonthlyDigitalTxnVolume: 44000,
        pastOnTimeRepaymentRatio: 0.87,
        status: 'SCORED',
        disbursedAmount: 0,
        interestAmount: 16800,
        totalDue: 136800,
        totalRepaid: 0,
        createdAt: now,
        updatedAt: now,
      },
      risk: {
        id: 'risk_002',
        loanId: 'loan_002',
        modelVersion: '1.0.0',
        pdScore: 0.28,
        creditScore: 732,
        riskTier: 'MEDIUM',
        anomalyFlag: false,
        topDrivers: [
          {
            feature: 'requestedAmount',
            label: 'Requested Loan Amount',
            impact: 0.19,
            direction: 'INCREASES_RISK',
            value: 120000,
          },
        ],
        explanationSummary: 'Risk tier MEDIUM (PD 0.28, score 732). Moderate ticket size relative to cashflow.',
        assessedAt: now,
      },
    },
  ];

  for (const item of sampleLoans) {
    const exists = queryOne(db, 'SELECT id FROM loans WHERE id = ?', [item.loan.id]);
    if (exists) continue;

    const appHash = computeImmutableApplicationHash(item.loan);
    const chainSubmit = await blockchainClient.submitApplication(
      borrower.hardhatAccountIndex,
      appHash,
      item.loan.requestedAmount,
      item.loan.tenureMonths
    );
    const onChainLoanId = chainSubmit?.onChainLoanId ?? null;

    if (onChainLoanId !== null) {
      await blockchainClient.recordRiskScore(
        onChainLoanId,
        item.risk.creditScore,
        item.risk.riskTier === 'LOW' ? 0 : item.risk.riskTier === 'MEDIUM' ? 1 : item.risk.riskTier === 'HIGH' ? 2 : 3,
        computeGenericEventHash({
          loanId: item.loan.id,
          pdScore: item.risk.pdScore,
          creditScore: item.risk.creditScore,
          riskTier: item.risk.riskTier,
        }),
        borrower.hardhatAccountIndex
      );
    }

    if (onChainLoanId !== null && item.loan.status === 'REPAYING') {
      await blockchainClient.approveLoan(lender.hardhatAccountIndex, onChainLoanId, item.loan.interestAmount);
      await blockchainClient.disburseLoan(lender.hardhatAccountIndex, onChainLoanId);
      await blockchainClient.repayLoan(borrower.hardhatAccountIndex, onChainLoanId, item.loan.totalRepaid);
    }

    execSql(
      db,
      `INSERT INTO loans (
        id, on_chain_loan_id, borrower_id, borrower_did, borrower_evm_address, lender_id,
        product_id, purpose, monthly_income, monthly_expenses, existing_debt_obligations,
        requested_amount, tenure_months, business_vintage_months, avg_monthly_digital_txn_volume,
        past_on_time_repayment_ratio, status, disbursed_amount, interest_amount, total_due,
        total_repaid, application_hash, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.loan.id,
        onChainLoanId,
        item.loan.borrowerId,
        item.loan.borrowerDid,
        item.loan.borrowerEvmAddress,
        item.loan.lenderId,
        item.loan.productId,
        item.loan.purpose,
        item.loan.monthlyIncome,
        item.loan.monthlyExpenses,
        item.loan.existingDebtObligations,
        item.loan.requestedAmount,
        item.loan.tenureMonths,
        item.loan.businessVintageMonths,
        item.loan.avgMonthlyDigitalTxnVolume,
        item.loan.pastOnTimeRepaymentRatio,
        item.loan.status,
        item.loan.disbursedAmount,
        item.loan.interestAmount,
        item.loan.totalDue,
        item.loan.totalRepaid,
        appHash,
        item.loan.createdAt,
        item.loan.updatedAt,
      ]
    );

    const assessHash = computeGenericEventHash({
      loanId: item.loan.id,
      pdScore: item.risk.pdScore,
      creditScore: item.risk.creditScore,
      riskTier: item.risk.riskTier,
    });

    execSql(
      db,
      `INSERT INTO risk_assessments (id, loan_id, model_version, pd_score, credit_score, risk_tier, anomaly_flag, top_drivers_json, explanation_summary, assessment_hash, assessed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.risk.id,
        item.risk.loanId,
        item.risk.modelVersion,
        item.risk.pdScore,
        item.risk.creditScore,
        item.risk.riskTier,
        item.risk.anomalyFlag ? 1 : 0,
        JSON.stringify(item.risk.topDrivers),
        item.risk.explanationSummary,
        assessHash,
        item.risk.assessedAt,
      ]
    );

    insertAuditEvent(db, {
      id: `aud_${crypto.randomUUID().slice(0, 8)}`,
      loanId: item.loan.id,
      sequence: 1,
      eventType: 'APPLICATION_SUBMITTED',
      offChainHash: appHash,
      onChainHash: chainSubmit ? appHash : null,
      txHash: chainSubmit?.txHash ?? null,
      blockNumber: chainSubmit?.blockNumber ?? null,
      actorDid: borrower.did,
      payloadSummary: 'Immutable application payload',
      timestamp: now,
    });

    insertTransaction(db, {
      id: `tx_${crypto.randomUUID().slice(0, 8)}`,
      loanId: item.loan.id,
      actorId: borrower.id,
      actorAddress: borrower.evmAddress,
      txType: 'APPLICATION_SUBMIT',
      status: chainSubmit ? 'CONFIRMED' : 'PENDING',
      txHash: chainSubmit?.txHash ?? null,
      blockNumber: chainSubmit?.blockNumber ?? null,
      amount: item.loan.requestedAmount,
      errorName: null,
      errorReason: null,
      createdAt: now,
    });
  }

  console.log('Seeded 4 accounts (ML-000001 to ML-000004), 3 loan products, and 2 loans (loan_001, loan_002).');
}

main()
  .then(() => {
    blockchainClient.dispose();
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    blockchainClient.dispose();
    process.exit(1);
  });

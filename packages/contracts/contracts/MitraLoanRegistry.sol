// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title MitraLoanRegistry
 * @notice On-chain RBAC participant registry, full loan lifecycle state machine, and immutable audit hash anchor.
 */
contract MitraLoanRegistry {
    enum Role {
        NONE,
        BORROWER,
        LENDER,
        ADMIN,
        AUDITOR
    }

    enum LoanState {
        NONE,
        APPLIED,
        SCORED,
        APPROVED,
        REJECTED,
        DISBURSED,
        ACTIVE_REPAYMENT,
        REPAID,
        DEFAULTED
    }

    struct LoanRecord {
        uint256 id;
        address borrower;
        address lender;
        uint256 principal;
        uint256 interestBps;
        uint256 interestAmount;
        uint256 totalDue;
        uint256 totalRepaid;
        uint16 tenureMonths;
        uint16 creditScore;
        uint8 riskTier;
        bytes32 applicationHash;
        bytes32 decisionHash;
        string agreementCid;
        bytes32 agreementSha256;
        LoanState state;
    }

    error UnauthorizedRole(address caller, Role required, Role actual);
    error InvalidLoanState(uint256 loanId, LoanState expected, LoanState actual);
    error OverRepayment(uint256 loanId, uint256 attempted, uint256 remainingDue);
    error ZeroAmount();
    error LoanAlreadyExists(uint256 loanId);
    error LoanNotFound(uint256 loanId);
    error ZeroAddress();

    address public admin;
    uint256 public nextLoanId = 1;

    mapping(address => Role) public participantRoles;
    mapping(uint256 => LoanRecord) private loans;
    mapping(uint256 => bytes32[]) private loanEventHashes;
    mapping(uint256 => bytes32) public lastEventHash;

    event ParticipantRegistered(address indexed participant, Role role);
    event LoanCreated(
        uint256 indexed loanId,
        address indexed borrower,
        uint256 principal,
        uint16 tenureMonths,
        bytes32 appHash
    );
    event DocumentAnchored(
        uint256 indexed loanId,
        string cid,
        bytes32 fileSha256,
        address indexed actor
    );
    event RiskScored(
        uint256 indexed loanId,
        uint16 creditScore,
        uint8 riskTier,
        bytes32 riskHash
    );
    event LoanApproved(
        uint256 indexed loanId,
        address indexed lender,
        uint256 interestBps,
        uint256 totalDue,
        bytes32 decisionHash
    );
    event LoanRejected(
        uint256 indexed loanId,
        address indexed lender,
        bytes32 decisionHash
    );
    event LoanDisbursed(
        uint256 indexed loanId,
        address indexed lender,
        uint256 principal
    );
    event RepaymentRecorded(
        uint256 indexed loanId,
        address indexed borrower,
        uint256 amount,
        uint256 totalRepaid,
        LoanState newState,
        bytes32 repaymentHash
    );
    event LoanDefaulted(uint256 indexed loanId, address indexed actor);
    event AuditAnchored(
        uint256 indexed loanId,
        uint256 indexed eventIndex,
        string eventType,
        bytes32 payloadHash,
        address indexed actor
    );

    constructor() {
        admin = msg.sender;
        participantRoles[msg.sender] = Role.ADMIN;
        emit ParticipantRegistered(msg.sender, Role.ADMIN);
    }

    modifier onlyAdmin() {
        if (participantRoles[msg.sender] != Role.ADMIN && msg.sender != admin) {
            revert UnauthorizedRole(msg.sender, Role.ADMIN, participantRoles[msg.sender]);
        }
        _;
    }

    modifier onlyBorrower() {
        Role actual = participantRoles[msg.sender];
        if (actual != Role.BORROWER && actual != Role.ADMIN) {
            revert UnauthorizedRole(msg.sender, Role.BORROWER, actual);
        }
        _;
    }

    modifier onlyBorrowerOrAdmin() {
        Role actual = participantRoles[msg.sender];
        if (actual != Role.BORROWER && actual != Role.ADMIN && msg.sender != admin) {
            revert UnauthorizedRole(msg.sender, Role.BORROWER, actual);
        }
        _;
    }

    modifier onlyLenderOrAdmin() {
        Role actual = participantRoles[msg.sender];
        if (actual != Role.LENDER && actual != Role.ADMIN) {
            revert UnauthorizedRole(msg.sender, Role.LENDER, actual);
        }
        _;
    }

    modifier onlyRegistered() {
        Role actual = participantRoles[msg.sender];
        if (actual == Role.NONE && msg.sender != admin) {
            revert UnauthorizedRole(msg.sender, Role.BORROWER, actual);
        }
        _;
    }

    function _anchorAudit(
        uint256 loanId,
        string memory eventType,
        bytes32 payloadHash
    ) internal {
        uint256 idx = loanEventHashes[loanId].length;
        loanEventHashes[loanId].push(payloadHash);
        lastEventHash[loanId] = payloadHash;
        emit AuditAnchored(loanId, idx, eventType, payloadHash, msg.sender);
    }

    function registerParticipant(address participant, Role role) external onlyAdmin {
        if (participant == address(0)) revert ZeroAddress();
        participantRoles[participant] = role;
        emit ParticipantRegistered(participant, role);
    }

    function createLoan(
        uint256 loanId,
        uint256 principal,
        uint16 tenureMonths,
        bytes32 appHash
    ) external onlyBorrower returns (uint256 assignedId) {
        if (principal == 0 || tenureMonths == 0) revert ZeroAmount();

        if (loanId == 0) {
            assignedId = nextLoanId++;
        } else {
            if (loans[loanId].state != LoanState.NONE) {
                revert LoanAlreadyExists(loanId);
            }
            assignedId = loanId;
            if (loanId >= nextLoanId) {
                nextLoanId = loanId + 1;
            }
        }

        loans[assignedId] = LoanRecord({
            id: assignedId,
            borrower: msg.sender,
            lender: address(0),
            principal: principal,
            interestBps: 0,
            interestAmount: 0,
            totalDue: principal,
            totalRepaid: 0,
            tenureMonths: tenureMonths,
            creditScore: 0,
            riskTier: 0,
            applicationHash: appHash,
            decisionHash: bytes32(0),
            agreementCid: "",
            agreementSha256: bytes32(0),
            state: LoanState.APPLIED
        });

        _anchorAudit(assignedId, "APPLICATION_SUBMITTED", appHash);
        emit LoanCreated(assignedId, msg.sender, principal, tenureMonths, appHash);
    }

    function anchorDocumentCid(
        uint256 loanId,
        string calldata cid,
        bytes32 fileSha256
    ) external onlyBorrowerOrAdmin {
        LoanRecord storage loan = loans[loanId];
        if (loan.state == LoanState.NONE) revert LoanNotFound(loanId);

        loan.agreementCid = cid;
        loan.agreementSha256 = fileSha256;

        _anchorAudit(loanId, "DOCUMENT_ANCHORED", fileSha256);
        emit DocumentAnchored(loanId, cid, fileSha256, msg.sender);
    }

    function recordRiskScore(
        uint256 loanId,
        uint16 creditScore,
        uint8 riskTier,
        bytes32 riskHash
    ) external onlyAdmin {
        LoanRecord storage loan = loans[loanId];
        if (loan.state == LoanState.NONE) revert LoanNotFound(loanId);
        if (loan.state != LoanState.APPLIED) {
            revert InvalidLoanState(loanId, LoanState.APPLIED, loan.state);
        }

        loan.creditScore = creditScore;
        loan.riskTier = riskTier;
        loan.state = LoanState.SCORED;

        _anchorAudit(loanId, "RISK_ASSESSED", riskHash);
        emit RiskScored(loanId, creditScore, riskTier, riskHash);
    }

    function approveLoan(
        uint256 loanId,
        uint256 interestBps,
        bytes32 decisionHash
    ) external onlyLenderOrAdmin {
        LoanRecord storage loan = loans[loanId];
        if (loan.state == LoanState.NONE) revert LoanNotFound(loanId);
        if (loan.state != LoanState.SCORED) {
            revert InvalidLoanState(loanId, LoanState.SCORED, loan.state);
        }

        uint256 interestAmount = (loan.principal * interestBps * uint256(loan.tenureMonths)) /
            (12 * 10000);

        loan.lender = msg.sender;
        loan.interestBps = interestBps;
        loan.interestAmount = interestAmount;
        loan.totalDue = loan.principal + interestAmount;
        loan.decisionHash = decisionHash;
        loan.state = LoanState.APPROVED;

        _anchorAudit(loanId, "LENDER_DECISION", decisionHash);
        emit LoanApproved(loanId, msg.sender, interestBps, loan.totalDue, decisionHash);
    }

    function rejectLoan(
        uint256 loanId,
        bytes32 decisionHash
    ) external onlyLenderOrAdmin {
        LoanRecord storage loan = loans[loanId];
        if (loan.state == LoanState.NONE) revert LoanNotFound(loanId);
        if (loan.state != LoanState.SCORED) {
            revert InvalidLoanState(loanId, LoanState.SCORED, loan.state);
        }

        loan.lender = msg.sender;
        loan.decisionHash = decisionHash;
        loan.state = LoanState.REJECTED;

        _anchorAudit(loanId, "LENDER_DECISION", decisionHash);
        emit LoanRejected(loanId, msg.sender, decisionHash);
    }

    function disburseLoan(uint256 loanId) external onlyLenderOrAdmin {
        LoanRecord storage loan = loans[loanId];
        if (loan.state == LoanState.NONE) revert LoanNotFound(loanId);
        if (loan.state != LoanState.APPROVED) {
            revert InvalidLoanState(loanId, LoanState.APPROVED, loan.state);
        }

        loan.state = LoanState.DISBURSED;
        bytes32 disburseHash = keccak256(
            abi.encodePacked(loanId, msg.sender, loan.principal)
        );
        _anchorAudit(loanId, "LOAN_DISBURSED", disburseHash);
        emit LoanDisbursed(loanId, msg.sender, loan.principal);
    }

    function makeRepayment(
        uint256 loanId,
        uint256 amount,
        bytes32 repaymentHash
    ) external {
        if (amount == 0) revert ZeroAmount();
        LoanRecord storage loan = loans[loanId];
        if (loan.state == LoanState.NONE) revert LoanNotFound(loanId);

        if (msg.sender != loan.borrower && participantRoles[msg.sender] != Role.ADMIN) {
            revert UnauthorizedRole(msg.sender, Role.BORROWER, participantRoles[msg.sender]);
        }

        if (
            loan.state != LoanState.DISBURSED &&
            loan.state != LoanState.ACTIVE_REPAYMENT
        ) {
            revert InvalidLoanState(loanId, LoanState.DISBURSED, loan.state);
        }

        uint256 remainingDue = loan.totalDue - loan.totalRepaid;
        if (amount > remainingDue) {
            revert OverRepayment(loanId, amount, remainingDue);
        }

        loan.totalRepaid += amount;
        loan.state = (loan.totalRepaid == loan.totalDue)
            ? LoanState.REPAID
            : LoanState.ACTIVE_REPAYMENT;

        _anchorAudit(
            loanId,
            loan.state == LoanState.REPAID ? "LOAN_REPAID" : "REPAYMENT_RECORDED",
            repaymentHash
        );
        emit RepaymentRecorded(
            loanId,
            msg.sender,
            amount,
            loan.totalRepaid,
            loan.state,
            repaymentHash
        );
    }

    function markDefaulted(uint256 loanId) external onlyLenderOrAdmin {
        LoanRecord storage loan = loans[loanId];
        if (loan.state == LoanState.NONE) revert LoanNotFound(loanId);
        if (
            loan.state != LoanState.DISBURSED &&
            loan.state != LoanState.ACTIVE_REPAYMENT
        ) {
            revert InvalidLoanState(loanId, LoanState.ACTIVE_REPAYMENT, loan.state);
        }

        loan.state = LoanState.DEFAULTED;
        bytes32 defaultHash = keccak256(
            abi.encodePacked(loanId, msg.sender, loan.totalRepaid)
        );
        _anchorAudit(loanId, "LOAN_DEFAULTED", defaultHash);
        emit LoanDefaulted(loanId, msg.sender);
    }

    function anchorEventHash(
        uint256 loanId,
        string calldata eventType,
        bytes32 eventHash
    ) external onlyRegistered {
        if (loans[loanId].state == LoanState.NONE) revert LoanNotFound(loanId);
        _anchorAudit(loanId, eventType, eventHash);
    }

    function getLoan(uint256 loanId) external view returns (LoanRecord memory) {
        if (loans[loanId].state == LoanState.NONE) revert LoanNotFound(loanId);
        return loans[loanId];
    }

    function getEventHashes(uint256 loanId) external view returns (bytes32[] memory) {
        if (loans[loanId].state == LoanState.NONE) revert LoanNotFound(loanId);
        return loanEventHashes[loanId];
    }
}

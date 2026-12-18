// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title MitraLoanRegistry
 * @notice On-chain RBAC participant registry, loan lifecycle state machine, and immutable audit hash anchor.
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
        SUBMITTED,
        APPROVED,
        REJECTED,
        DISBURSED,
        REPAID
    }

    struct LoanRecord {
        uint256 id;
        address borrower;
        address lender;
        uint256 principal;
        uint256 interestAmount;
        uint256 totalDue;
        uint256 totalRepaid;
        bytes32 applicationHash;
        LoanState state;
    }

    error UnauthorizedRole(address caller, Role required, Role actual);
    error InvalidLoanState(uint256 loanId, LoanState expected, LoanState actual);
    error OverRepayment(uint256 loanId, uint256 attempted, uint256 remainingDue);
    error LoanNotFound(uint256 loanId);
    error ZeroAmount();
    error ZeroAddress();

    address public admin;
    uint256 public nextLoanId = 1;

    mapping(address => Role) public participantRoles;
    mapping(uint256 => LoanRecord) private loans;
    mapping(uint256 => bytes32[]) private loanEventHashes;

    event ParticipantRegistered(address indexed participant, Role role);
    event ApplicationSubmitted(uint256 indexed loanId, address indexed borrower, bytes32 applicationHash, uint256 principal);
    event AuditEventAnchored(uint256 indexed loanId, uint256 indexed eventIndex, string eventType, bytes32 eventHash, address indexed actor);
    event LoanApproved(uint256 indexed loanId, address indexed lender, uint256 totalDue);
    event LoanRejected(uint256 indexed loanId, address indexed lender);
    event LoanDisbursed(uint256 indexed loanId, address indexed lender, uint256 principal);
    event RepaymentRecorded(uint256 indexed loanId, address indexed borrower, uint256 amount, uint256 totalRepaid, bool fullyRepaid);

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

    modifier onlyLenderOrAdmin() {
        Role actual = participantRoles[msg.sender];
        if (actual != Role.LENDER && actual != Role.ADMIN) {
            revert UnauthorizedRole(msg.sender, Role.LENDER, actual);
        }
        _;
    }

    function registerParticipant(address participant, Role role) external onlyAdmin {
        if (participant == address(0)) revert ZeroAddress();
        participantRoles[participant] = role;
        emit ParticipantRegistered(participant, role);
    }

    function submitApplication(bytes32 applicationHash, uint256 requestedAmount) external returns (uint256 loanId) {
        if (requestedAmount == 0) revert ZeroAmount();
        Role callerRole = participantRoles[msg.sender];
        if (callerRole != Role.BORROWER && callerRole != Role.ADMIN) {
            revert UnauthorizedRole(msg.sender, Role.BORROWER, callerRole);
        }

        loanId = nextLoanId++;
        loans[loanId] = LoanRecord({
            id: loanId,
            borrower: msg.sender,
            lender: address(0),
            principal: requestedAmount,
            interestAmount: 0,
            totalDue: requestedAmount,
            totalRepaid: 0,
            applicationHash: applicationHash,
            state: LoanState.SUBMITTED
        });

        loanEventHashes[loanId].push(applicationHash);
        emit ApplicationSubmitted(loanId, msg.sender, applicationHash, requestedAmount);
        emit AuditEventAnchored(loanId, 0, "APPLICATION_SUBMITTED", applicationHash, msg.sender);
    }

    function anchorEventHash(uint256 loanId, string calldata eventType, bytes32 eventHash) external {
        if (loans[loanId].state == LoanState.NONE) revert LoanNotFound(loanId);
        uint256 idx = loanEventHashes[loanId].length;
        loanEventHashes[loanId].push(eventHash);
        emit AuditEventAnchored(loanId, idx, eventType, eventHash, msg.sender);
    }

    function approveLoan(uint256 loanId, uint256 interestAmount) external onlyLenderOrAdmin {
        LoanRecord storage loan = loans[loanId];
        if (loan.state == LoanState.NONE) revert LoanNotFound(loanId);
        if (loan.state != LoanState.SUBMITTED) {
            revert InvalidLoanState(loanId, LoanState.SUBMITTED, loan.state);
        }

        loan.lender = msg.sender;
        loan.interestAmount = interestAmount;
        loan.totalDue = loan.principal + interestAmount;
        loan.state = LoanState.APPROVED;

        emit LoanApproved(loanId, msg.sender, loan.totalDue);
    }

    function rejectLoan(uint256 loanId) external onlyLenderOrAdmin {
        LoanRecord storage loan = loans[loanId];
        if (loan.state == LoanState.NONE) revert LoanNotFound(loanId);
        if (loan.state != LoanState.SUBMITTED) {
            revert InvalidLoanState(loanId, LoanState.SUBMITTED, loan.state);
        }

        loan.lender = msg.sender;
        loan.state = LoanState.REJECTED;
        emit LoanRejected(loanId, msg.sender);
    }

    function disburseLoan(uint256 loanId) external onlyLenderOrAdmin {
        LoanRecord storage loan = loans[loanId];
        if (loan.state == LoanState.NONE) revert LoanNotFound(loanId);
        if (loan.state != LoanState.APPROVED) {
            revert InvalidLoanState(loanId, LoanState.APPROVED, loan.state);
        }

        loan.state = LoanState.DISBURSED;
        emit LoanDisbursed(loanId, msg.sender, loan.principal);
    }

    function repayLoan(uint256 loanId, uint256 amount) external {
        if (amount == 0) revert ZeroAmount();
        LoanRecord storage loan = loans[loanId];
        if (loan.state == LoanState.NONE) revert LoanNotFound(loanId);
        if (loan.state != LoanState.DISBURSED) {
            revert InvalidLoanState(loanId, LoanState.DISBURSED, loan.state);
        }

        uint256 remainingDue = loan.totalDue - loan.totalRepaid;
        if (amount > remainingDue) {
            revert OverRepayment(loanId, amount, remainingDue);
        }

        loan.totalRepaid += amount;
        bool fullyRepaid = loan.totalRepaid == loan.totalDue;
        if (fullyRepaid) {
            loan.state = LoanState.REPAID;
        }

        emit RepaymentRecorded(loanId, msg.sender, amount, loan.totalRepaid, fullyRepaid);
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

/**
 * Centralised transactional email templates. Every interpolated value is
 * HTML-escaped. Security alerts never contain passwords, codes or tokens;
 * only the verification and recovery templates carry their short-lived code.
 */

const BRAND = "Nkrankwanta Community Bank";
const PRODUCT = "Digital Banking Management Portal";

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

export const formatAccraTime = (date = new Date()) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Accra",
    dateStyle: "full",
    timeStyle: "short",
  }).format(date) + " (GMT, Africa/Accra)";

const UNAUTHORISED_ADVICE =
  "If you did not perform this action, contact the bank's system administrator immediately and do not share your password, authenticator codes or backup codes with anyone.";

function layout({ heading, intro, rows = [], code, outro }) {
  const rowsHtml = rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:6px 0;color:#5b6360;font-size:14px;width:140px;vertical-align:top">${escapeHtml(label)}</td><td style="padding:6px 0;color:#111614;font-size:14px">${escapeHtml(value)}</td></tr>`,
    )
    .join("");
  const codeHtml = code
    ? `<p style="margin:24px 0;text-align:center"><span style="display:inline-block;padding:14px 24px;border-radius:8px;background:#111614;color:#FF8050;font-size:28px;font-weight:700;letter-spacing:8px;font-family:Consolas,Menlo,monospace">${escapeHtml(code)}</span></p>`
    : "";
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:0;background:#f3f4f4;font-family:Inter,Segoe UI,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f4;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e5e4">
<tr><td style="background:#0D1110;padding:20px 28px"><p style="margin:0;color:#F8F9FA;font-size:18px;font-weight:700">${BRAND}</p><p style="margin:4px 0 0;color:#B5BCB9;font-size:12px">${PRODUCT}</p></td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 12px;font-size:20px;color:#111614">${escapeHtml(heading)}</h1>
<p style="margin:0 0 12px;font-size:15px;line-height:1.55;color:#2a302d">${escapeHtml(intro)}</p>
${codeHtml}
${rowsHtml ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:16px 0;width:100%;border-top:1px solid #e2e5e4">${rowsHtml}</table>` : ""}
<p style="margin:16px 0 0;font-size:14px;line-height:1.55;color:#5b6360">${escapeHtml(outro)}</p>
</td></tr>
<tr><td style="padding:16px 28px;background:#f8f9f9;color:#7a817e;font-size:12px;line-height:1.5">This is an automated security message from the ${BRAND} ${PRODUCT} (academic prototype). Please do not reply to this email.</td></tr>
</table></td></tr></table></body></html>`;

  const text = [
    `${BRAND} - ${PRODUCT}`,
    "",
    heading,
    "",
    intro,
    code ? `\nCode: ${code}\n` : "",
    ...rows.map(([label, value]) => `${label}: ${value}`),
    "",
    outro,
  ]
    .filter((line) => line !== undefined)
    .join("\n");

  // The intro doubles as the short in-app notification message (no greeting or rows).
  return { html, text, intro };
}

const detailRows = ({ occurredAt, device, ipAddress }) => [
  ["Date and time", formatAccraTime(occurredAt)],
  ...(device ? [["Device", device]] : []),
  ...(ipAddress ? [["IP address", ipAddress]] : []),
];

export const emailTemplates = {
  emailVerification: ({ code, expiresInMinutes }) => ({
    subject: `${BRAND}: verify your email address`,
    ...layout({
      heading: "Verify your email address",
      intro: `Use this code to verify your email address. It expires in ${expiresInMinutes} minutes and can only be used once.`,
      code,
      outro: "If you did not try to sign in, you can ignore this email. Never share this code with anyone, including bank staff.",
    }),
  }),

  passwordRecovery: ({ code, expiresInMinutes }) => ({
    subject: `${BRAND}: password reset code`,
    ...layout({
      heading: "Reset your password",
      intro: `We received a request to reset your password. Use this code to continue. It expires in ${expiresInMinutes} minutes and can only be used once.`,
      code,
      outro: "If you did not request a password reset, ignore this email; your password will not change. Never share this code with anyone.",
    }),
  }),

  // Onboarding never carries a password or code: the user sets their own
  // password through the recovery flow, which also verifies the address.
  accountOnboarding: ({ name, username, roleLabel, setupUrl }) => ({
    subject: `${BRAND}: your portal account is ready`,
    ...layout({
      heading: `Welcome, ${name}`,
      intro: `An administrator has created a ${roleLabel} account for you. To activate it, open ${setupUrl}, enter this email address and follow the steps to set your own password. A one-time code will be emailed to you.`,
      rows: [
        ["Username", username],
        ["Role", roleLabel],
        ["Set up at", setupUrl],
      ],
      outro: "After setting your password, sign in and set up an authenticator app; two-factor authentication is mandatory. The bank will never ask for your password, codes or backup codes.",
    }),
  }),

  loginAlert: (details) => ({
    subject: `${BRAND}: new sign-in to your account`,
    ...layout({
      heading: "New sign-in to your account",
      intro: "Your account was signed in to after successful password and two-factor verification.",
      rows: detailRows(details),
      outro: UNAUTHORISED_ADVICE,
    }),
  }),

  passwordChanged: (details) => ({
    subject: `${BRAND}: your password was changed`,
    ...layout({
      heading: "Your password was changed",
      intro: "The password for your account was changed. Your other active sessions have been signed out.",
      rows: detailRows(details),
      outro: UNAUTHORISED_ADVICE,
    }),
  }),

  passwordResetCompleted: (details) => ({
    subject: `${BRAND}: your password was reset`,
    ...layout({
      heading: "Your password was reset",
      intro: "Your password was reset using a recovery code sent to this email address. All existing sessions have been signed out. Two-factor verification is still required to sign in.",
      rows: detailRows(details),
      outro: UNAUTHORISED_ADVICE,
    }),
  }),

  twoFactorEnabled: (details) => ({
    subject: `${BRAND}: two-factor authentication enabled`,
    ...layout({
      heading: "Two-factor authentication is now active",
      intro: "An authenticator app was successfully linked to your account. You will need a code from it each time you sign in. Keep your backup codes somewhere safe and private.",
      rows: detailRows(details),
      outro: UNAUTHORISED_ADVICE,
    }),
  }),

  securityChange: ({ description, ...details }) => ({
    subject: `${BRAND}: important security change`,
    ...layout({
      heading: "Important security change",
      intro: description,
      rows: detailRows(details),
      outro: UNAUTHORISED_ADVICE,
    }),
  }),

  // Banking notices carry no identity references, balances or full account numbers.
  customerRegistered: ({ name, reference }) => ({
    subject: `${BRAND}: your customer record was created`,
    ...layout({
      heading: `Welcome, ${name}`,
      intro: "The bank has registered you as a customer. Identity (KYC) checks are completed separately by bank staff before accounts can be opened.",
      rows: [["Customer reference", reference]],
      outro: "If you did not expect this message, contact the bank. Never share passwords or codes with anyone.",
    }),
  }),

  accountOpened: ({ name, accountType, maskedNumber }) => ({
    subject: `${BRAND}: a new account was opened`,
    ...layout({
      heading: `Hello ${name}, your account is open`,
      intro: `A ${accountType} account was opened for you. It starts with a zero balance; deposits appear only after they are recorded and approved.`,
      rows: [
        ["Account", maskedNumber],
        ["Account type", accountType],
      ],
      outro: "If you did not request this account, contact the bank immediately.",
    }),
  }),

  bankingStatusChanged: ({ name, subject, statusLabel }) => ({
    subject: `${BRAND}: ${subject} status updated`,
    ...layout({
      heading: `Hello ${name}`,
      intro: `The status of your ${subject} is now: ${statusLabel}.`,
      rows: [["Updated", formatAccraTime(new Date())]],
      outro: "If you have questions about this change, contact the bank.",
    }),
  }),

  kycDecision: ({ name, verified }) => ({
    subject: `${BRAND}: identity check ${verified ? "completed" : "needs attention"}`,
    ...layout({
      heading: `Hello ${name}`,
      intro: verified
        ? "Bank staff have reviewed and verified your identity documents (KYC). Your accounts can now be opened or activated."
        : "Bank staff could not verify your identity documents (KYC). Please visit the branch with your Ghana Card and a passport photograph.",
      rows: [["Reviewed", formatAccraTime(new Date())]],
      outro: "The bank never asks for your password or authenticator codes.",
    }),
  }),

  // Field operations (Phase 9B). Collector notices carry references only, never customer contact or KYC data.
  fieldAssignmentNotice: ({ name, event, reference, customerReference, purpose, scheduledFor, reason }) => {
    const intro = {
      created: "A field visit has been assigned to you. Open My Assignments in the portal for the instructions.",
      reassigned: "A field visit previously assigned to you has been reassigned to another Collector. Do not visit or collect for it.",
      cancelled: "A field visit assigned to you has been cancelled. Do not visit or collect for it.",
      returned: "A Bank Officer reviewed your visit report and returned it for follow-up. Open My Assignments for the review notes.",
    }[event];
    return {
      subject: `${BRAND}: field visit ${reference} ${event === "created" ? "assigned" : event}`,
      ...layout({
        heading: `Hello ${name}`,
        intro,
        rows: [
          ["Assignment", reference],
          ["Customer reference", customerReference],
          ["Purpose", purpose],
          ["Scheduled for", scheduledFor],
          ...(reason ? [["Reason / notes", reason]] : []),
        ],
        outro: "This is an operational notice. Never share your password or authenticator codes.",
      }),
    };
  },

  collectionSubmitted: ({ name, reference, amount, maskedAccount, collectedAt }) => ({
    subject: `${BRAND}: collection ${reference} recorded, pending verification`,
    ...layout({
      heading: `Hello ${name}`,
      intro:
        "A bank Collector recorded a collection from you. It is PENDING INDEPENDENT VERIFICATION and has not yet been credited. This message is not a receipt.",
      rows: [
        ["Transaction reference", reference],
        ["Amount", amount],
        ["Account", maskedAccount],
        ["Collected", collectedAt],
      ],
      outro: "If you did not hand over this amount, contact the bank immediately and quote the reference.",
    }),
  }),

  /** Customer notice of a verification decision. Internal rejection reasons are never included. */
  transactionDecision: ({ name, event, reference, amount, maskedAccount, receiptReference }) => {
    const copy = {
      approved: ["approved and credited", "Your collection was independently verified and credited to your account. Your receipt is available in the portal."],
      rejected: ["could not be verified", "Your collection could not be verified and has not been credited. The bank will follow up with you; you can also contact the bank and quote the reference."],
      reversed: ["reversed", "An approved collection on your account was reversed by the bank. The original receipt is kept for your records and both entries appear on your statement."],
    }[event];
    return {
      subject: `${BRAND}: transaction ${reference} ${copy[0]}`,
      ...layout({
        heading: `Hello ${name}`,
        intro: copy[1],
        rows: [["Transaction reference", reference], ["Amount", amount], ["Account", maskedAccount], ...(receiptReference ? [["Receipt", receiptReference]] : [])],
        outro: "Academic prototype record. If you do not recognise this transaction, contact the bank immediately.",
      }),
    };
  },

  /** Phase 9E Collector / reviewer notices about a daily cash declaration (no internal investigation details). */
  reconciliationNotice: ({ name, event, reference, reportingDate, declared }) => {
    const copy = {
      submitted: ["recorded", "Your daily cash declaration was recorded and awaits independent reconciliation by a Bank Officer."],
      assigned: ["assigned for review", "A daily cash declaration was assigned to you for independent reconciliation."],
      matched: ["reconciled", "Your daily cash declaration was independently counted and reconciled."],
      discrepancy: ["needs review", "A Bank Officer identified a difference on your daily cash declaration. You may be asked for clarification in the portal."],
      clarification: ["clarification requested", "A Bank Officer asked for clarification on your daily cash declaration. Open your Daily Summary in the portal to respond."],
      resolved: ["resolved", "The difference on your daily cash declaration was resolved with a documented explanation."],
    }[event];
    return {
      subject: `${BRAND}: cash declaration ${reference} ${copy[0]}`,
      ...layout({
        heading: `Hello ${name}`,
        intro: copy[1],
        rows: [["Declaration", reference], ...(reportingDate ? [["Collection date", reportingDate]] : []), ...(declared ? [["Declared cash", declared]] : [])],
        outro: "Operational reconciliation notice. It does not change any account balance.",
      }),
    };
  },

  /** Phase 9E staff notices about operational exceptions (titles only, never investigation notes). */
  exceptionNotice: ({ name, event, reference, title }) => {
    const copy = {
      assigned: ["assigned to you", "An operational exception was assigned to you for investigation."],
      escalated: ["escalated", "An operational exception was escalated and needs management attention."],
      resolved: ["resolved", "An operational exception you reported was resolved."],
      response: ["has a Collector response", "The Collector answered a clarification request on an exception you are investigating."],
    }[event];
    return {
      subject: `${BRAND}: exception ${reference} ${copy[0]}`,
      ...layout({ heading: `Hello ${name}`, intro: copy[1], rows: [["Exception", reference], ["Summary", title]], outro: "Sign in to the portal to review the full record." }),
    };
  },

  /** Collector notice of a verification decision on their collection, with permitted correction instructions. */
  collectionDecision: ({ name, event, reference, amount, reason, instructions }) => ({
    subject: `${BRAND}: collection ${reference} ${event === "approved" ? "approved" : event === "correction" ? "returned for correction" : "rejected"}`,
    ...layout({
      heading: `Hello ${name}`,
      intro:
        event === "approved"
          ? "A Bank Officer independently approved your collection. The final receipt is available in the portal."
          : event === "correction"
            ? "A Bank Officer rejected your collection and asked for one corrected submission. Open Transaction Status in the portal to submit it."
            : "A Bank Officer rejected your collection. No correction was requested; follow up with the customer and your supervisor.",
      rows: [["Transaction reference", reference], ["Amount", amount], ...(reason ? [["Reason", reason]] : []), ...(instructions ? [["Correction instructions", instructions]] : [])],
      outro: "Do not collect again for this reference unless instructed.",
    }),
  }),

  /** Customer loan notices. Internal appraisal notes and rejection reasons are never included. */
  loanNotice: ({ name, event, loanReference, reference, amount, maskedAccount, receiptReference, firstDueDate }) => {
    const copy = {
      application_submitted: ["application submitted", "Your loan application was recorded and submitted for independent review by a Bank Officer. No funds have moved."],
      approved: ["approved", "Your loan application was approved. The funds are credited only after a separate disbursement is independently verified; you will be notified."],
      rejected: ["not approved", "Your loan application was not approved. Contact the bank for more information."],
      disbursed: ["disbursed", "Your loan was disbursed to your account. Your repayment schedule is available in the portal."],
      repayment_submitted: ["repayment recorded", "A bank Collector recorded a loan repayment from you. It is PENDING INDEPENDENT VERIFICATION and does not yet reduce your loan. This message is not a receipt."],
      repayment_approved: ["repayment approved", "Your loan repayment was independently verified and applied to your loan. Your receipt is available in the portal."],
      repayment_rejected: ["repayment not verified", "A loan repayment could not be verified and has not been applied to your loan. Contact the bank and quote the reference."],
      completed: ["fully repaid", "Your loan is fully repaid. Thank you."],
    }[event];
    return {
      subject: `${BRAND}: loan ${loanReference} ${copy[0]}`,
      ...layout({
        heading: `Hello ${name}`,
        intro: copy[1],
        rows: [
          ["Loan reference", loanReference],
          ...(reference ? [["Transaction reference", reference]] : []),
          ...(amount ? [["Amount", amount]] : []),
          ...(maskedAccount ? [["Account", maskedAccount]] : []),
          ...(firstDueDate ? [["First instalment due", firstDueDate]] : []),
          ...(receiptReference ? [["Receipt", receiptReference]] : []),
        ],
        outro: "Academic prototype record under simplified demonstration loan terms. If you do not recognise this loan, contact the bank immediately.",
      }),
    };
  },

  /** Phase 9F scheduled reminders: factual, non-threatening, no penalties or deadlines beyond the schedule. */
  operationalReminder: ({ name, event, reference, dueDate, amount, reportingDate, count }) => {
    const copy = {
      upcoming_installment: [`loan ${reference} instalment due ${dueDate}`, `A reminder that an instalment of ${amount} on loan ${reference} is due on ${dueDate}. Repayments are recorded by your Collector or at the branch and apply only after independent verification.`],
      overdue_installment: [`loan ${reference} instalment past due`, `Our records show ${amount} unpaid on the loan ${reference} instalment that was due on ${dueDate}. If you have already paid, please ignore this message or contact the bank with your receipt.`],
      cash_declaration: [`cash declaration for ${reportingDate} outstanding`, `You recorded cash collections on ${reportingDate} that are not yet in a daily cash declaration. Open Daily Summary in the portal to declare them.`],
      pending_reviews: [`${count} review item(s) awaiting you`, `You have ${count} item(s) assigned to you for independent review (transactions, loan applications or cash declarations). Open the portal to continue.`],
    }[event];
    return {
      subject: `${BRAND}: ${copy[0]}`,
      ...layout({ heading: `Hello ${name}`, intro: copy[1], rows: [], outro: "Automated reminder from the academic prototype. Never share your password or codes." }),
    };
  },

  /** Staff loan workflow notices (Bank Officer review assignment, Administrator returned application). */
  loanStaffNotice: ({ name, event, loanReference, reason }) => ({
    subject: `${BRAND}: loan ${loanReference} ${event === "returned" ? "returned for correction" : "assigned for review"}`,
    ...layout({
      heading: `Hello ${name}`,
      intro:
        event === "returned"
          ? "A Bank Officer returned this loan application for correction. Edit the draft and resubmit it for review."
          : "A loan application was assigned to you for independent review. Open Loan Applications in the portal.",
      rows: [["Loan reference", loanReference], ...(reason ? [["Reason", reason]] : [])],
      outro: "Do not act on loan records outside the portal.",
    }),
  }),

  newDeviceSignIn: ({ deviceLabel, ...details }) => ({
    subject: `${BRAND}: sign-in from a new device`,
    ...layout({
      heading: "Sign-in from a new device",
      intro: `Your password was just used to sign in from a device we have not seen before (${deviceLabel}). If this was you, no action is needed. If not, change your password now, then open My Profile and block the device.`,
      rows: detailRows(details),
      outro: UNAUTHORISED_ADVICE,
    }),
  }),
};

export const smsTemplates = {
  loginAlert: ({ occurredAt }) =>
    `NKB Security: New sign-in to your account on ${formatAccraTime(occurredAt)}. Not you? Contact the bank administrator immediately.`,
  passwordResetCompleted: ({ occurredAt }) =>
    `NKB Security: Your password was reset on ${formatAccraTime(occurredAt)}. Not you? Contact the bank administrator immediately.`,
  passwordChanged: ({ occurredAt }) =>
    `NKB Security: Your password was changed on ${formatAccraTime(occurredAt)}. Not you? Contact the bank administrator immediately.`,
  twoFactorEnabled: ({ occurredAt }) =>
    `NKB Security: Two-factor authentication was enabled on ${formatAccraTime(occurredAt)}. Not you? Contact the bank administrator.`,
  newDeviceSignIn: ({ occurredAt, deviceLabel }) =>
    `NKB Security: Sign-in from a new device (${deviceLabel}) on ${formatAccraTime(occurredAt)}. Not you? Contact the bank and block the device in My Profile.`,
  securityChange: ({ occurredAt }) =>
    `NKB Security: A security setting on your account changed on ${formatAccraTime(occurredAt)}. Not you? Contact the bank administrator.`,
};

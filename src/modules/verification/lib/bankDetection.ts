export interface DetectedBankMetadata {
  bankName?: string;
  branchName?: string;
  ifscCode?: string;
  accountHolderName?: string;
  city?: string;
  state?: string;
  source: "saved_profile" | "ifsc_directory" | "account_pattern";
  confidence: "exact" | "suggested";
}

export interface SavedBankProfile {
  accountNumber: string;
  accountHolderName: string;
  ifscCode: string;
  bankName: string;
  branchName?: string;
}

const IFSC_BANK_PREFIX_MAP: Record<string, string> = {
  SBIN: "State Bank of India",
  HDFC: "HDFC Bank",
  ICIC: "ICICI Bank",
  UTIB: "Axis Bank",
  PUNB: "Punjab National Bank",
  KKBK: "Kotak Mahindra Bank",
  BARB: "Bank of Baroda",
  CNRB: "Canara Bank",
  UBIN: "Union Bank of India",
  IDFB: "IDFC FIRST Bank",
  YESB: "Yes Bank",
  INDB: "IndusInd Bank",
  IOBA: "Indian Overseas Bank",
  BKID: "Bank of India",
  IDIB: "Indian Bank",
  MAHB: "Bank of Maharashtra",
  CBIN: "Central Bank of India",
  UCBA: "UCO Bank",
  PSIB: "Punjab & Sind Bank",
  FDRL: "Federal Bank",
  SIBL: "South Indian Bank",
  KVBL: "Karur Vysya Bank",
  CIUB: "City Union Bank",
  RATN: "RBL Bank",
  KARB: "Karnataka Bank",
  SCBL: "Standard Chartered Bank",
  HSBC: "HSBC Bank",
  DBSS: "DBS Bank India",
  AIRP: "Airtel Payments Bank",
  PYTM: "Paytm Payments Bank",
  IPOS: "India Post Payments Bank",
  JIOP: "Jio Payments Bank",
  AUBL: "AU Small Finance Bank",
  ESFB: "Equitas Small Finance Bank",
  UJVN: "Ujjivan Small Finance Bank",
};

interface AccountPatternRule {
  prefix: RegExp;
  lengths: number[];
  bankName: string;
  sampleIfscPrefix: string;
}

// Non-ambiguous common Indian bank account numbering prefixes used for instant field suggestions
const ACCOUNT_NUMBER_PATTERN_RULES: AccountPatternRule[] = [
  { prefix: /^(?:50100|50200|00010)/, lengths: [14], bankName: "HDFC Bank", sampleIfscPrefix: "HDFC0" },
  { prefix: /^(?:91|92)[0-9]/, lengths: [15], bankName: "Axis Bank", sampleIfscPrefix: "UTIB0" },
  { prefix: /^(?:000|62|63|100)[0-9]/, lengths: [12], bankName: "ICICI Bank", sampleIfscPrefix: "ICIC0" },
  { prefix: /^(?:10|20|30|40|50)[0-9]/, lengths: [11], bankName: "State Bank of India", sampleIfscPrefix: "SBIN0" },
  { prefix: /^(?:01|02|03|04|05|15)[0-9]/, lengths: [16], bankName: "Punjab National Bank", sampleIfscPrefix: "PUNB0" },
  { prefix: /^(?:10|11|12|20)[0-9]/, lengths: [13], bankName: "Canara Bank", sampleIfscPrefix: "CNRB0" },
  { prefix: /^(?:01|02|05|10|20)[0-9]/, lengths: [14], bankName: "Bank of Baroda", sampleIfscPrefix: "BARB0" },
  { prefix: /^(?:30|40|50|60)[0-9]/, lengths: [15], bankName: "Union Bank of India", sampleIfscPrefix: "UBIN0" },
];

export function normalizeAccountNumber(raw?: string | null): string {
  return String(raw || "").replace(/[^0-9]/g, "").slice(0, 18);
}

export function normalizeIfscCode(raw?: string | null): string {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 11);
}

export function detectBankFromIfscPrefix(ifscRaw?: string | null): DetectedBankMetadata | null {
  const ifsc = normalizeIfscCode(ifscRaw);
  if (ifsc.length < 4) return null;
  const prefix = ifsc.slice(0, 4);
  const bankName = IFSC_BANK_PREFIX_MAP[prefix];
  if (!bankName) return null;
  const branchHint =
    ifsc.length === 11 && /^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)
      ? `Branch Code ${ifsc.slice(5)}`
      : undefined;
  return {
    bankName,
    branchName: branchHint,
    ifscCode: ifsc,
    source: "ifsc_directory",
    confidence: ifsc.length === 11 ? "exact" : "suggested",
  };
}

export function detectBankFieldsFromAccountNumber(params: {
  accountNumber: string;
  savedProfiles?: SavedBankProfile[];
}): DetectedBankMetadata | null {
  const digits = normalizeAccountNumber(params.accountNumber);
  if (digits.length < 6) return null;

  // 1) Exact match against user's previously saved / verified bank accounts
  if (Array.isArray(params.savedProfiles) && digits.length >= 9) {
    const exactMatch = params.savedProfiles.find(
      (p) => normalizeAccountNumber(p.accountNumber) === digits,
    );
    if (exactMatch) {
      return {
        accountHolderName: exactMatch.accountHolderName,
        ifscCode: normalizeIfscCode(exactMatch.ifscCode),
        bankName: exactMatch.bankName,
        branchName: exactMatch.branchName,
        source: "saved_profile",
        confidence: "exact",
      };
    }
  }

  // 2) Prefix + digit length structural detection for Indian bank accounts
  for (const rule of ACCOUNT_NUMBER_PATTERN_RULES) {
    if (rule.lengths.includes(digits.length) && rule.prefix.test(digits)) {
      return {
        bankName: rule.bankName,
        ifscCode: rule.sampleIfscPrefix,
        source: "account_pattern",
        confidence: "suggested",
      };
    }
  }

  return null;
}

export const BANK_IFSC_CODES_COUNT = Object.keys(IFSC_BANK_PREFIX_MAP).length;

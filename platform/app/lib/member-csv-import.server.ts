import { requirePermission } from "./authorization.server";

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_DATA_ROWS = 25;
const MAX_COLUMNS = 32;
const PREVIEW_TTL_MS = 24 * 60 * 60 * 1000;

const IMPORT_FIELDS = [
  "memberNumber",
  "displayName",
  "department",
  "academicSession",
  "joinedAt",
] as const;

type ImportField = (typeof IMPORT_FIELDS)[number];

export interface MemberCsvColumnMapping {
  memberNumber: string;
  displayName: string;
  department?: string;
  academicSession?: string;
  joinedAt?: string;
}

interface PersistedMemberCsvColumnMapping {
  memberNumber: number;
  displayName: number;
  department?: number;
  academicSession?: number;
  joinedAt?: number;
}

type CsvColumnMappingForAnalysis = {
  memberNumber: string | number;
  displayName: string | number;
  department?: string | number;
  academicSession?: string | number;
  joinedAt?: string | number;
};

export interface MemberCsvCandidate {
  rowNumber: number;
  memberNumber: string;
  displayName: string;
  department: string | null;
  academicSession: string | null;
  joinedAt: string | null;
}

export interface MemberCsvRowError {
  rowNumber: number;
  codes: string[];
}

export interface MemberCsvPreviewResult {
  batchId: string;
  checksumSha256: string;
  expiresAt: string;
  totalRows: number;
  acceptedRows: number;
  rejectedRows: number;
  errorCounts: Record<string, number>;
  rows: MemberCsvCandidate[];
  rowErrors: MemberCsvRowError[];
  ignoredHeaders: string[];
}

export class MemberCsvImportError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = "MemberCsvImportError";
    this.code = code;
    this.status = status;
  }
}

function requiredText(value: string, label: string, maxLength: number) {
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength) {
    throw new MemberCsvImportError(
      "INVALID_INPUT",
      `${label} must contain between 1 and ${maxLength} characters.`,
    );
  }
  return normalized;
}

mport { requirePermission } from "./authorization.server";

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_DATA_ROWS = 25;
const MAX_COLUMNS = 32;
const PREVIEW_TTL_MS = 24 * 60 * 60 * 1000;

const IMPORT_FIELDS = [
  "memberNumber",
  "displayName",
  "department",
  "academicSession",
  "joinedAt",
] as const;

type ImportField = (typeof IMPORT_FIELDS)[number];

export interface MemberCsvColumnMapping {
  memberNumber: string;
  displayName: string;
  department?: string;
  academicSession?: string;
  joinedAt?: string;
}

interface PersistedMemberCsvColumnMapping {
  memberNumber: number;
  displayName: number;
  department?: number;
  academicSession?: number;
  joinedAt?: number;
}

type CsvColumnMappingForAnalysis = {
  memberNumber: string | number;
  displayName: string | number;
  department?: string | number;
  academicSession?: string | number;
  joinedAt?: string | number;
};

export interface MemberCsvCandidate {
  rowNumber: number;
  memberNumber: string;
  displayName: string;
  department: string | null;
  academicSession: string | null;
  joinedAt: string | null;
}

export interface MemberCsvRowError {
  rowNumber: number;
  codes: string[];
}

export interface MemberCsvPreviewResult {
  batchId: string;
  checksumSha256: string;
  expiresAt: string;
  totalRows: number;
  acceptedRows: number;
  rejectedRows: number;
  errorCounts: Record<string, number>;
  rows: MemberCsvCandidate[];
  rowErrors: MemberCsvRowError[];
  ignoredHeaders: string[];
}

export class MemberCsvImportError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = "MemberCsvImportError";
    this.code = code;
    this.status = status;
  }
}

function requiredText(value: string, label: string, maxLength: number) {
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength) {
    throw new MemberCsvImportError(
      "INVALID_INPUT",
      `${label} must contain between 1 and ${maxLength} characters.`,
    );
  }
  return normalized;
}

function sanitizeSourceLabel(value: string) {
  const basename = value.trim().split(/[\\/]/).pop() ?? "";
  const safe = basename
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^A-Za-z0-9._ -]/g, "_")
    .trim()
    .slice(0, 120);
  return safe || "member-import.csv";
}

async function sha256Hex(bytes: Uint8Array) {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function assertCsvBytes(bytes: Uint8Array) {
  if (!(bytes instanceof Uint8Array)) {
    throw new MemberCsvImportError("INVALID_FILE", "A CSV file is required.");
  }
  if (bytes.byteLength > MAX_FILE_BYTES) {
    throw new MemberCsvImportError(
      "FILE_TOO_LARGE",
      `CSV files must be ${MAX_FILE_BYTES / 1024 / 1024} MB or smaller.`,
    );
  }
}

function decodeUtf8(bytes: Uint8Array) {
  assertCsvBytes(bytes);
  let text: string;
  try {
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    throw new MemberCsvImportError(
      "INVALID_UTF8",
      "The CSV must be valid UTF-8. Re-export it as UTF-8 and try again.",
    );
  }

  if (text.includes("\u0000")) {
    throw new MemberCsvImportError(
      "NUL_BYTE",
      "The CSV contains an invalid NUL character.",
    );
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Strict RFC-4180-style parser; no values are written to logs or D1. */
export function parseMemberCsvText(text: string): string[][] {
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let afterQuote = false;

  const finishField = () => {
    row.push(field);
    field = "";
    afterQuote = false;
  };
  const finishRow = () => {
    finishField();
    records.push(row);
    row = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (afterQuote) {
      if (character === ",") {
        finishField();
      } else if (character === "\n") {
        finishRow();
      } else if (character === "\r") {
        if (text[index + 1] === "\n") index += 1;
        finishRow();
      } else if (character !== " " && character !== "\t") {
        throw new MemberCsvImportError(
          "MALFORMED_CSV",
          "The CSV contains characters after a closing quote.",
        );
      }
      continue;
    }

    if (character === '"') {
      if (field.length !== 0) {
        throw new MemberCsvImportError(
          "MALFORMED_CSV",
          "A quoted CSV field must begin with a quote.",
        );
      }
      inQuotes = true;
    } else if (character === ",") {
      finishField();
    } else if (character === "\n") {
      finishRow();
    } else if (character === "\r") {
      if (text[index + 1] === "\n") index += 1;
      finishRow();
    } else {
      field += character;
    }
  }

  if (inQuotes) {
    throw new MemberCsvImportError(
      "MALFORMED_CSV",
      "The CSV contains an unterminated quoted field.",
    );
  }

  if (field.length > 0 || row.length > 0 || afterQuote) {
    finishRow();
  }

  return records;
}

function normalizeHeader(value: string) {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function isSensitiveHeader(value: string) {
  const header = normalizeHeader(value);
  return /(email|phone|mobile|address|blood|guardian|national_id|\bnid\b|birth_certificate|identity|photo|image|passport)/.test(
    header,
  );
}

function validateMapping(
  headers: string[],
  mapping: CsvColumnMappingForAnalysis,
) {
  const normalizedHeaders = headers.map(normalizeHeader);
  if (normalizedHeaders.some((header) => !header)) {
    throw new MemberCsvImportError(
      "EMPTY_HEADER",
      "Every CSV column must have a non-empty header.",
    );
  }

  if (new Set(normalizedHeaders).size !== normalizedHeaders.length) {
    throw new MemberCsvImportError(
      "DUPLICATE_HEADERS",
      "The CSV contains duplicate column headers.",
    );
  }

  const sensitive = headers.filter(isSensitiveHeader);
  if (sensitive.length > 0) {
    throw new MemberCsvImportError(
      "SENSITIVE_COLUMNS",
      "Remove private contact, identity, guardian, photo, and similar personal-data columns before uploading this roster CSV.",
    );
  }

  const selected = new Map<ImportField, number>();
  const used = new Set<number>();

  for (const fieldName of IMPORT_FIELDS) {
    const selectedHeader = mapping[fieldName];
    if (selectedHeader === undefined || selectedHeader === "") {
      if (fieldName === "memberNumber" || fieldName === "displayName") {
        throw new MemberCsvImportError(
          "MISSING_REQUIRED_MAPPING",
          "Map both the member number and display name columns.",
        );
      }
      continue;
    }

    const headerIndex = typeof selectedHeader === "number"
      ? selectedHeader
      : normalizedHeaders.indexOf(normalizeHeader(selectedHeader));
    if (
      !Number.isInteger(headerIndex) ||
      headerIndex < 0 ||
      headerIndex >= headers.length
    ) {
      throw new MemberCsvImportError(
        "MAPPED_HEADER_NOT_FOUND",
        `The mapped CSV column for ${fieldName} was not found.`,
      );
    }
    if (used.has(headerIndex)) {
      throw new MemberCsvImportError(
        "DUPLICATE_MAPPING",
        "A CSV column cannot be mapped to more than one member field.",
      );
    }

    used.add(headerIndex);
    selected.set(fieldName, headerIndex);
  }

  return {
    selected,
    ignoredHeaders: headers.filter((_header, index) => !used.has(index)),
    // Store numeric indexes only; uploaded header strings can contain arbitrary text.
    persistedMapping: Object.fromEntries([...selected.entries()]) as Record<string, number>,
  };
}

function isFormulaLike(value: string) {
  return /^[\u0000-\u0020]*[=+\-@]/.test(value);
}

function optionalField(value: string | undefined, maxLength: number) {
  const normalized = value?.trim() ?? "";
  if (!normalized) return null;
  if (normalized.length > maxLength) return undefined;
  return normalized;
}

function normalizeMemberNumber(value: string) {
  const normalized = value.trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9-]{1,23}$/.test(normalized) ? normalized : null;
}

function normalizeJoinedAt(value: string | undefined) {
  const normalized = value?.trim() ?? "";
  if (!normalized) return null;

  const day = normalized.slice(0, 10);
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(day)) return undefined;
  const parsedDay = new Date(`${day}T00:00:00.000Z`);
  if (
    Number.isNaN(parsedDay.getTime()) ||
    parsedDay.toISOString().slice(0, 10) !== day
  ) {
    return undefined;
  }

  if (normalized.length === 10) return parsedDay.toISOString();

  if (
    !/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?(?:Z|[+-]\\d{2}:\\d{2})$/.test(
      normalized,
    )
  ) {
    return undefined;
  }

  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}mport { requirePermission } from "./authorization.server";

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_DATA_ROWS = 25;
const MAX_COLUMNS = 32;
const PREVIEW_TTL_MS = 24 * 60 * 60 * 1000;

const IMPORT_FIELDS = [
  "memberNumber",
  "displayName",
  "department",
  "academicSession",
  "joinedAt",
] as const;

type ImportField = (typeof IMPORT_FIELDS)[number];

export interface MemberCsvColumnMapping {
  memberNumber: string;
  displayName: string;
  department?: string;
  academicSession?: string;
  joinedAt?: string;
}

export interface MemberCsvCandidate {
  rowNumber: number;
  memberNumber: string;
  displayName: string;
  department: string | null;
  academicSession: string | null;
  joinedAt: string | null;
}

export interface MemberCsvRowError {
  rowNumber: number;
  codes: string[];
}

export interface MemberCsvPreviewResult {
  batchId: string;
  checksumSha256: string;
  expiresAt: string;
  totalRows: number;
  acceptedRows: number;
  rejectedRows: number;
  errorCounts: Record<string, number>;
  rows: MemberCsvCandidate[];
  rowErrors: MemberCsvRowError[];
  ignoredHeaders: string[];
}

export class MemberCsvImportError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = "MemberCsvImportError";
    this.code = code;
    this.status = status;
  }
}

function requiredText(value: string, label: string, maxLength: number) {
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength) {
    throw new MemberCsvImportError(
      "INVALID_INPUT",
      `${label} must contain between 1 and ${maxLength} characters.`,
    );
  }
  return normalized;
}

function sanitizeSourceLabel(value: string) {
  const basename = value.trim().split(/[\\/]/).pop() ?? "";
  const safe = basename
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^A-Za-z0-9._ -]/g, "_")
    .trim()
    .slice(0, 120);
  return safe || "member-import.csv";
}

async function sha256Hex(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function assertCsvBytes(bytes: Uint8Array) {
  if (!(bytes instanceof Uint8Array)) {
    throw new MemberCsvImportError("INVALID_FILE", "A CSV file is required.");
  }
  if (bytes.byteLength > MAX_FILE_BYTES) {
    throw new MemberCsvImportError(
      "FILE_TOO_LARGE",
      `CSV files must be ${MAX_FILE_BYTES / 1024 / 1024} MB or smaller.`,
    );
  }
}

function decodeUtf8(bytes: Uint8Array) {
  assertCsvBytes(bytes);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new MemberCsvImportError(
      "INVALID_UTF8",
      "The CSV must be valid UTF-8. Re-export it as UTF-8 and try again.",
    );
  }

  if (text.includes("\u0000")) {
    throw new MemberCsvImportError(
      "NUL_BYTE",
      "The CSV contains an invalid NUL character.",
    );
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Strict RFC-4180-style parser; no values are written to logs or D1. */
export function parseMemberCsvText(text: string): string[][] {
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let afterQuote = false;

  const finishField = () => {
    row.push(field);
    field = "";
    afterQuote = false;
  };
  const finishRow = () => {
    finishField();
    records.push(row);
    row = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (afterQuote) {
      if (character === ",") {
        finishField();
      } else if (character === "\n") {
        finishRow();
      } else if (character === "\r") {
        if (text[index + 1] === "\n") index += 1;
        finishRow();
      } else if (character !== " " && character !== "\t") {
        throw new MemberCsvImportError(
          "MALFORMED_CSV",
          "The CSV contains characters after a closing quote.",
        );
      }
      continue;
    }

    if (character === '"') {
      if (field.length !== 0) {
        throw new MemberCsvImportError(
          "MALFORMED_CSV",
          "A quoted CSV field must begin with a quote.",
        );
      }
      inQuotes = true;
    } else if (character === ",") {
      finishField();
    } else if (character === "\n") {
      finishRow();
    } else if (character === "\r") {
      if (text[index + 1] === "\n") index += 1;
      finishRow();
    } else {
      field += character;
    }
  }

  if (inQuotes) {
    throw new MemberCsvImportError(
      "MALFORMED_CSV",
      "The CSV contains an unterminated quoted field.",
    );
  }

  if (field.length > 0 || row.length > 0 || afterQuote) {
    finishRow();
  }

  return records;
}

function normalizeHeader(value: string) {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function isSensitiveHeader(value: string) {
  const header = normalizeHeader(value);
  return /(email|phone|mobile|address|blood|guardian|national_id|\bnid\b|birth_certificate|identity|photo|image|passport)/.test(
    header,
  );
}

function validateMapping(
  headers: string[],
  mapping: CsvColumnMappingForAnalysis,
) {
  const normalizedHeaders = headers.map(normalizeHeader);
  if (normalizedHeaders.some((header) => !header)) {
    throw new MemberCsvImportError(
      "EMPTY_HEADER",
      "Every CSV column must have a non-empty header.",
    );
  }

  if (new Set(normalizedHeaders).size !== normalizedHeaders.length) {
    throw new MemberCsvImportError(
      "DUPLICATE_HEADERS",
      "The CSV contains duplicate column headers.",
    );
  }

  const sensitive = headers.filter(isSensitiveHeader);
  if (sensitive.length > 0) {
    throw new MemberCsvImportError(
      "SENSITIVE_COLUMNS",
      "Remove private contact, identity, guardian, photo, and similar personal-data columns before uploading this roster CSV.",
    );
  }

  const selected = new Map<ImportField, number>();
  const used = new Set<number>();

  for (const fieldName of IMPORT_FIELDS) {
    const selectedHeader = mapping[fieldName];
    if (!selectedHeader) {
      if (fieldName === "memberNumber" || fieldName === "displayName") {
        throw new MemberCsvImportError(
          "MISSING_REQUIRED_MAPPING",
          "Map both the member number and display name columns.",
        );
      }
      continue;
    }

    const headerIndex = normalizedHeaders.indexOf(normalizeHeader(selectedHeader));
    if (headerIndex < 0) {
      throw new MemberCsvImportError(
        "MAPPED_HEADER_NOT_FOUND",
        `The mapped CSV header for ${fieldName} was not found.`,
      );
    }
    if (used.has(headerIndex)) {
      throw new MemberCsvImportError(
        "DUPLICATE_MAPPING",
        "A CSV column cannot be mapped to more than one member field.",
      );
    }

    used.add(headerIndex);
    selected.set(fieldName, headerIndex);
  }

  return {
    selected,
    ignoredHeaders: headers.filter((_header, index) => !used.has(index)),
    persistedMapping: Object.fromEntries(
      [...selected.entries()].map(([field, index]) => [field, headers[index]]),
    ) as Record<string, string>,
  };
}

function isFormulaLike(value: string) {
  return /^[\u0000-\u0020]*[=+\-@]/.test(value);
}

function optionalField(value: string | undefined, maxLength: number) {
  const normalized = value?.trim() ?? "";
  if (!normalized) return null;
  if (normalized.length > maxLength) return undefined;
  return normalized;
}

function normalizeMemberNumber(value: string) {
  const normalized = value.trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9-]{1,23}$/.test(normalized) ? normalized : null;
}

function normalizeJoinedAt(value: string | undefined) {
  const normalized = value?.trim() ?? "";
  if (!normalized) return null;
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(normalized)) {
    return undefined;
  }
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

function increment(counts: Record<string, number>, code: string) {
  counts[code] = (counts[code] ?? 0) + 1;
}

async function analyzeCsv(
  db: D1Database,
  bytes: Uint8Array,
  mapping: CsvColumnMappingForAnalysis,
) {
  const text = decodeUtf8(bytes);
  const records = parseMemberCsvText(text);
  if (records.length === 0) {
    throw new MemberCsvImportError("EMPTY_FILE", "The CSV file is empty.");
  }

  const [headerRow, ...dataRows] = records;
  if (headerRow.length > MAX_COLUMNS) {
    throw new MemberCsvImportError(
      "TOO_MANY_COLUMNS",
      `CSV files may contain at most ${MAX_COLUMNS} columns.`,
    );
  }

  const { selected, ignoredHeaders, persistedMapping } = validateMapping(
    headerRow,
    mapping,
  );

  const nonEmptyRows = dataRows
    .map((cells, index) => ({ cells, rowNumber: index + 2 }))
    .filter(({ cells }) => cells.some((cell) => cell.trim() !== ""));

  if (nonEmptyRows.length === 0) {
    throw new MemberCsvImportError("NO_DATA_ROWS", "The CSV contains no member rows.");
  }
  if (nonEmptyRows.length > MAX_DATA_ROWS) {
    throw new MemberCsvImportError(
      "ROW_LIMIT_EXCEEDED",
      `Each import batch is limited to ${MAX_DATA_ROWS} rows. Split larger rosters into separately reviewed batches.`,
    );
  }

  const rows: MemberCsvCandidate[] = [];
  const rowErrors: MemberCsvRowError[] = [];
  const errorCounts: Record<string, number> = {};
  const seenNumbers = new Set<string>();

  const addError = (rowNumber: number, codes: string[]) => {
    const uniqueCodes = [...new Set(codes)];
    if (uniqueCodes.length === 0) return;
    rowErrors.push({ rowNumber, codes: uniqueCodes });
    for (const code of uniqueCodes) increment(errorCounts, code);
  };

  for (const { cells, rowNumber } of nonEmptyRows) {
    const errors: string[] = [];

    if (cells.length !== headerRow.length) {
      addError(rowNumber, ["COLUMN_COUNT_MISMATCH"]);
      continue;
    }

    if (cells.some(isFormulaLike)) {
      addError(rowNumber, ["FORMULA_CELL"]);
      continue;
    }

    const get = (fieldName: ImportField) => {
      const index = selected.get(fieldName);
      return index === undefined ? undefined : cells[index];
    };

    const memberNumber = normalizeMemberNumber(get("memberNumber") ?? "");
    if (!memberNumber) errors.push("INVALID_MEMBER_NUMBER");

    const displayName = (get("displayName") ?? "").trim();
    if (!displayName || displayName.length > 120) {
      errors.push("INVALID_DISPLAY_NAME");
    }

    const department = optionalField(get("department"), 80);
    if (department === undefined) errors.push("INVALID_DEPARTMENT");

    const academicSession = optionalField(get("academicSession"), 40);
    if (academicSession === undefined) errors.push("INVALID_ACADEMIC_SESSION");

    const joinedAt = normalizeJoinedAt(get("joinedAt"));
    if (joinedAt === undefined) errors.push("INVALID_JOINED_AT");

    if (memberNumber) {
      if (seenNumbers.has(memberNumber)) {
        errors.push("DUPLICATE_IN_FILE");
      } else {
        seenNumbers.add(memberNumber);
      }
    }

    if (errors.length > 0) {
      addError(rowNumber, errors);
      continue;
    }

    rows.push({
      rowNumber,
      memberNumber: memberNumber!,
      displayName,
      department: department ?? null,
      academicSession: academicSession ?? null,
      joinedAt: joinedAt ?? null,
    });
  }

  if (rows.length > 0) {
    const placeholders = rows.map(() => "?").join(", ");
    const existing = await db.prepare(
      `SELECT member_number FROM club_members
       WHERE member_number COLLATE NOCASE IN (${placeholders})`,
    ).bind(...rows.map((row) => row.memberNumber))
      .all<{ member_number: string }>();

    const existingNumbers = new Set(
      existing.results.map((row) => row.member_number.toUpperCase()),
    );
    const duplicates = new Set<string>();

    for (const candidate of rows) {
      if (existingNumbers.has(candidate.memberNumber)) {
        duplicates.add(candidate.memberNumber);
        addError(candidate.rowNumber, ["MEMBER_NUMBER_EXISTS"]);
      }
    }

    if (duplicates.size > 0) {
      for (let index = rows.length - 1; index >= 0; index -= 1) {
        if (duplicates.has(rows[index].memberNumber)) rows.splice(index, 1);
      }
    }
  }

  return {
    rows,
    rowErrors,
    errorCounts,
    totalRows: nonEmptyRows.length,
    acceptedRows: rows.length,
    rejectedRows: rowErrors.length,
    ignoredHeaders,
    persistedMapping,
  };
}

export interface PreviewMemberCsvImportInput {
  fileName: string;
  bytes: Uint8Array;
  mapping: MemberCsvColumnMapping;
}

export async function previewMemberCsvImport(
  db: D1Database,
  actorUserId: string,
  input: PreviewMemberCsvImportInput,
): Promise<MemberCsvPreviewResult> {
  await requirePermission(db, actorUserId, "members.manage");

  const suppliedFileName = requiredText(input.fileName, "File name", 512);
  if (!suppliedFileName.toLowerCase().endsWith(".csv")) {
    throw new MemberCsvImportError("INVALID_FILE_TYPE", "Upload a .csv file.");
  }
  // Never persist an arbitrary user-supplied filename.
  const sourceLabel = "Reviewed member roster CSV";
  assertCsvBytes(input.bytes);
  const checksumSha256 = await sha256Hex(input.bytes);
  const analysis = await analyzeCsv(db, input.bytes, input.mapping);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + PREVIEW_TTL_MS).toISOString();
  const batchId = crypto.randomUUID();
  const summaryJson = JSON.stringify({
    version: 1,
    errorCounts: analysis.errorCounts,
    ignoredColumnCount: analysis.ignoredHeaders.length,
  });
  const reason = "Reviewed CSV dry-run created";
  const actorAuditId = crypto.randomUUID();

  const results = await db.batch([
    db.prepare(
      `INSERT INTO member_import_batches (
         id, source_kind, status, source_label, source_checksum_sha256,
         total_rows, accepted_rows, rejected_rows, summary_json, mapping_json,
         created_by_user_id, created_at, expires_at
       ) VALUES (?, 'csv', 'previewed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      batchId,
      sourceLabel,
      checksumSha256,
      analysis.totalRows,
      analysis.acceptedRows,
      analysis.rejectedRows,
      summaryJson,
      JSON.stringify(analysis.persistedMapping),
      actorUserId,
      now.toISOString(),
      expiresAt,
    ),
    db.prepare(
      `INSERT INTO audit_events (
         id, actor_user_id, event_key, target_type, target_id, reason, metadata_json
       ) VALUES (?, ?, 'members.import.previewed', 'member_import_batch', ?, ?, ?)`,
    ).bind(
      actorAuditId,
      actorUserId,
      batchId,
      reason,
      JSON.stringify({
        checksumSha256,
        totalRows: analysis.totalRows,
        acceptedRows: analysis.acceptedRows,
        rejectedRows: analysis.rejectedRows,
        errorCounts: analysis.errorCounts,
      }),
    ),
  ]);

  if (results[0]?.meta?.changes !== 1 || results[1]?.meta?.changes !== 1) {
    throw new MemberCsvImportError(
      "PREVIEW_FAILED",
      "The import preview could not be recorded. No members were created.",
      500,
    );
  }

  return {
    batchId,
    checksumSha256,
    expiresAt,
    totalRows: analysis.totalRows,
    acceptedRows: analysis.acceptedRows,
    rejectedRows: analysis.rejectedRows,
    errorCounts: analysis.errorCounts,
    rows: analysis.rows,
    rowErrors: analysis.rowErrors,
    ignoredHeaders: analysis.ignoredHeaders,
  };
}

export interface CommitMemberCsvImportInput {
  batchId: string;
  bytes: Uint8Array;
  expectedChecksumSha256: string;
  confirm: boolean;
  reason: string;
}

export async function commitMemberCsvImport(
  db: D1Database,
  actorUserId: string,
  input: CommitMemberCsvImportInput,
) {
  await requirePermission(db, actorUserId, "members.manage");

  if (input.confirm !== true) {
    throw new MemberCsvImportError(
      "CONFIRMATION_REQUIRED",
      "Explicit confirmation is required before committing the reviewed import.",
    );
  }

  const batchId = requiredText(input.batchId, "Batch ID", 128);
  const reason = requiredText(input.reason, "Commit reason", 500);
  if (!/^[0-9a-f]{64}$/.test(input.expectedChecksumSha256)) {
    throw new MemberCsvImportError(
      "INVALID_CHECKSUM",
      "The expected CSV checksum is invalid.",
    );
  }

  const batch = await db.prepare(
    `SELECT id, status, source_checksum_sha256, total_rows, accepted_rows,
            rejected_rows, mapping_json, expires_at
     FROM member_import_batches
     WHERE id = ? AND source_kind = 'csv'
     LIMIT 1`,
  ).bind(batchId).first<{
    id: string;
    status: string;
    source_checksum_sha256: string | null;
    total_rows: number;
    accepted_rows: number;
    rejected_rows: number;
    mapping_json: string;
    expires_at: string | null;
  }>();

  if (!batch || batch.status !== "previewed") {
    throw new MemberCsvImportError(
      "BATCH_NOT_PREVIEWED",
      "This import batch does not exist or is no longer available for review.",
      409,
    );
  }

  const now = new Date();
  const nowIso = now.toISOString();

  if (!batch.expires_at || batch.expires_at <= nowIso) {
    throw new MemberCsvImportError(
      "PREVIEW_EXPIRED",
      "This import preview has expired. Upload the CSV again to create a fresh review.",
      409,
    );
  }

  assertCsvBytes(input.bytes);
  const checksumSha256 = await sha256Hex(input.bytes);
  if (
    checksumSha256 !== batch.source_checksum_sha256 ||
    checksumSha256 !== input.expectedChecksumSha256
  ) {
    throw new MemberCsvImportError(
      "CHECKSUM_MISMATCH",
      "The selected CSV differs from the reviewed file. Create a new preview before committing.",
      409,
    );
  }

  let mapping: PersistedMemberCsvColumnMapping;
  try {
    mapping = JSON.parse(batch.mapping_json) as PersistedMemberCsvColumnMapping;
  } catch {
    throw new MemberCsvImportError(
      "INVALID_STORED_MAPPING",
      "The stored import mapping is invalid. Create a new preview.",
      500,
    );
  }

  const analysis = await analyzeCsv(db, input.bytes, mapping);

  if (
    analysis.totalRows !== batch.total_rows ||
    analysis.acceptedRows !== batch.accepted_rows ||
    analysis.rejectedRows !== batch.rejected_rows
  ) {
    throw new MemberCsvImportError(
      "RECONCILIATION_CHANGED",
      "The CSV reconciliation result changed. Create a new preview before committing.",
      409,
    );
  }

  if (analysis.rejectedRows !== 0 || analysis.acceptedRows === 0) {
    throw new MemberCsvImportError(
      "IMPORT_HAS_REJECTED_ROWS",
      "This batch contains rejected rows. Correct the CSV and create a new preview; partial imports are not allowed.",
      409,
    );
  }

  const commitId = crypto.randomUUID();
  const committedBy = actorUserId;
  const statements = [
    db.prepare(
      `UPDATE member_import_batches
       SET status = 'committed',
           commit_id = ?,
           committed_by_user_id = ?,
           committed_at = ?,
           commit_reason = ?
       WHERE id = ?
         AND status = 'previewed'
         AND source_checksum_sha256 = ?
         AND expires_at > ?
         AND accepted_rows = ?
         AND rejected_rows = 0`,
    ).bind(
      commitId,
      committedBy,
      nowIso,
      reason,
      batchId,
      checksumSha256,
      nowIso,
      analysis.acceptedRows,
    ),
  ];

  for (const candidate of analysis.rows) {
    const memberId = crypto.randomUUID();
    const statusEventId = crypto.randomUUID();
    const memberAuditId = crypto.randomUUID();
    const joinedAt = candidate.joinedAt ?? nowIso;
    const commitGuard = `EXISTS (
      SELECT 1 FROM member_import_batches
      WHERE id = ? AND status = 'committed' AND commit_id = ?
        AND source_checksum_sha256 = ? AND committed_by_user_id = ?
    )`;

    statements.push(
      db.prepare(
        `INSERT INTO club_members (
           id, member_number, display_name, department, academic_session,
           membership_status, joined_at, status_changed_at, created_at, updated_at,
           created_by_user_id, updated_by_user_id, source_type, source_reference,
           source_batch_id, creation_reason
         )
         SELECT ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, 'csv', ?, ?, ?
         WHERE ${commitGuard}`,
      ).bind(
        memberId,
        candidate.memberNumber,
        candidate.displayName,
        candidate.department,
        candidate.academicSession,
        joinedAt,
        nowIso,
        nowIso,
        nowIso,
        committedBy,
        committedBy,
        `member_import_batch:${batchId}:row:${candidate.rowNumber}`,
        batchId,
        reason,
        batchId,
        commitId,
        checksumSha256,
        committedBy,
      ),
    );

    statements.push(
      db.prepare(
        `INSERT INTO member_status_events (
           id, member_id, previous_status, new_status, reason,
           changed_by_user_id, change_source, changed_at
         )
         SELECT ?, ?, NULL, 'active', ?, ?, 'csv', ?
         WHERE ${commitGuard}
           AND EXISTS (SELECT 1 FROM club_members WHERE id = ? AND source_batch_id = ?)`,
      ).bind(
        statusEventId,
        memberId,
        reason,
        committedBy,
        nowIso,
        batchId,
        commitId,
        checksumSha256,
        committedBy,
        memberId,
        batchId,
      ),
    );

    statements.push(
      db.prepare(
        `INSERT INTO audit_events (
           id, actor_user_id, event_key, target_type, target_id, reason, metadata_json
         )
         SELECT ?, ?, 'members.created', 'club_member', ?, ?, ?
         WHERE ${commitGuard}
           AND EXISTS (SELECT 1 FROM club_members WHERE id = ? AND source_batch_id = ?)`,
      ).bind(
        memberAuditId,
        committedBy,
        memberId,
        reason,
        JSON.stringify({
          sourceType: "csv",
          sourceBatchId: batchId,
          memberNumber: candidate.memberNumber,
        }),
        batchId,
        commitId,
        checksumSha256,
        committedBy,
        memberId,
        batchId,
      ),
    );
  }

  statements.push(
    db.prepare(
      `INSERT INTO audit_events (
         id, actor_user_id, event_key, target_type, target_id, reason, metadata_json
       )
       SELECT ?, ?, 'members.import.committed', 'member_import_batch', ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM member_import_batches
         WHERE id = ? AND status = 'committed' AND commit_id = ?
           AND committed_by_user_id = ? AND source_checksum_sha256 = ?
       )`,
    ).bind(
      crypto.randomUUID(),
      committedBy,
      batchId,
      reason,
      JSON.stringify({
        checksumSha256,
        totalRows: analysis.totalRows,
        acceptedRows: analysis.acceptedRows,
      }),
      batchId,
      commitId,
      committedBy,
      checksumSha256,
    ),
  );

  const results = await db.batch(statements);
  if (
    results[0]?.meta?.changes !== 1 ||
    results.slice(1).some((result) => result.meta?.changes !== 1)
  ) {
    throw new MemberCsvImportError(
      "COMMIT_CONFLICT",
      "The import was not committed. The batch may have been used already or a member number changed during review; no partial roster was accepted.",
      409,
    );
  }

  return {
    batchId,
    commitId,
    totalRows: analysis.totalRows,
    createdMembers: analysis.acceptedRows,
    committedAt: nowIso,
  };
}

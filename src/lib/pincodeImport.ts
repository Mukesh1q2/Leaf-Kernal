export interface ParsedPincodeRow {
  pincode: string;
  city: string | null;
  state: string | null;
  estimated_days: number;
  cod_available: boolean;
}

export interface InvalidPincodeRow {
  rowNumber: number;
  rawPincode: string;
  reason: string;
}

export interface PincodeParseSummary {
  validRows: ParsedPincodeRow[];
  invalidRows: InvalidPincodeRow[];
  duplicatePincodes: string[];
  missingRequiredColumns: string[];
}

function normalizeHeaderKey(key: string): string {
  return key
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function parseCodValue(val: unknown): boolean | null {
  if (typeof val === "boolean") return val;
  if (typeof val === "number") {
    if (val === 1) return true;
    if (val === 0) return false;
    return null;
  }
  const s = String(val ?? "").trim().toLowerCase();
  if (!s) return true; // default true when cell blank
  if (["true", "yes", "y", "1", "available", "enabled"].includes(s)) return true;
  if (["false", "no", "n", "0", "unavailable", "disabled"].includes(s)) return false;
  return null;
}

export function normalizeAndValidatePincodeRows(rawObjects: Record<string, unknown>[]): PincodeParseSummary {
  if (!Array.isArray(rawObjects) || rawObjects.length === 0) {
    return {
      validRows: [],
      invalidRows: [],
      duplicatePincodes: [],
      missingRequiredColumns: ["pincode"],
    };
  }

  const normalizedObjects = rawObjects.map((obj) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[normalizeHeaderKey(k)] = v;
    }
    return out;
  });

  const firstKeys = new Set(Object.keys(normalizedObjects[0] || {}));
  const missingRequiredColumns: string[] = [];
  if (!firstKeys.has("pincode")) {
    missingRequiredColumns.push("pincode");
  }
  if (missingRequiredColumns.length > 0) {
    return {
      validRows: [],
      invalidRows: [],
      duplicatePincodes: [],
      missingRequiredColumns,
    };
  }

  const seen = new Set<string>();
  const duplicateSet = new Set<string>();
  const validRows: ParsedPincodeRow[] = [];
  const invalidRows: InvalidPincodeRow[] = [];

  normalizedObjects.forEach((row, idx) => {
    const rowNumber = idx + 2; // +2 accounts for 1-based header row
    const rawPin = String(row.pincode ?? "").trim().replace(/\.0$/, "");
    if (!/^[1-9][0-9]{5}$/.test(rawPin)) {
      invalidRows.push({
        rowNumber,
        rawPincode: rawPin || "(empty)",
        reason: "Must be a 6-digit Indian PIN code starting with 1-9",
      });
      return;
    }

    const rawDays = String(row.estimated_days ?? "").trim();
    let days = 5;
    if (rawDays) {
      const parsedDays = Number(rawDays);
      if (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 30) {
        invalidRows.push({
          rowNumber,
          rawPincode: rawPin,
          reason: "estimated_days must be a whole number between 1 and 30",
        });
        return;
      }
      days = parsedDays;
    }

    const codParsed = parseCodValue(row.cod_available);
    if (codParsed === null) {
      invalidRows.push({
        rowNumber,
        rawPincode: rawPin,
        reason: "cod_available must be true/false (or yes/no, 1/0)",
      });
      return;
    }

    if (seen.has(rawPin)) {
      duplicateSet.add(rawPin);
      return;
    }
    seen.add(rawPin);

    const city = String(row.city ?? "").trim() || null;
    const state = String(row.state ?? "").trim() || null;

    validRows.push({
      pincode: rawPin,
      city,
      state,
      estimated_days: days,
      cod_available: codParsed,
    });
  });

  return {
    validRows,
    invalidRows,
    duplicatePincodes: Array.from(duplicateSet),
    missingRequiredColumns: [],
  };
}

export const PINCODE_TEMPLATE_ROWS = [
  { pincode: "110001", city: "New Delhi", state: "Delhi", estimated_days: 2, cod_available: true },
  { pincode: "400001", city: "Mumbai", state: "Maharashtra", estimated_days: 3, cod_available: true },
  { pincode: "560001", city: "Bengaluru", state: "Karnataka", estimated_days: 4, cod_available: false },
];

export function buildPincodeCsvTemplate(): string {
  const header = "pincode,city,state,estimated_days,cod_available";
  const lines = PINCODE_TEMPLATE_ROWS.map(
    (r) => `${r.pincode},${r.city},${r.state},${r.estimated_days},${r.cod_available}`
  );
  return [header, ...lines].join("\n");
}

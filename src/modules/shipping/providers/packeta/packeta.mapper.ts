import { XMLParser } from 'fast-xml-parser';
import {
  PacketaCurrentStatus,
  PacketaPacketAttributes,
  PacketaStatusRecord,
  PacketaValidatePoint,
} from './packeta.types';

const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: true,
  removeNSPrefix: true,
  allowBooleanAttributes: false,
  processEntities: true,
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const toStr = (value: unknown): string =>
  value === undefined || value === null ? '' : String(value);

const toInt = (value: unknown): number => {
  const parsed = Number.parseInt(toStr(value), 10);
  return Number.isFinite(parsed) ? parsed : 0;
};

const toNullableInt = (value: unknown): number | null => {
  const parsed = Number.parseInt(toStr(value), 10);
  return Number.isFinite(parsed) ? parsed : null;
};

const toBool = (value: unknown): boolean => {
  const normalized = toStr(value).toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
};

/** Builds the inner `<packetAttributes>` element for create/validate calls. */
export function serializePacketAttributes(
  attributes: PacketaPacketAttributes,
): string {
  const fields: Array<[string, unknown]> = [
    ['number', attributes.number],
    ['name', attributes.name],
    ['surname', attributes.surname],
    ['company', attributes.company],
    ['email', attributes.email],
    ['phone', attributes.phone],
    ['addressId', attributes.addressId],
    ['currency', attributes.currency],
    ['cod', attributes.cod],
    ['value', attributes.value],
    ['weight', attributes.weight],
    ['eshop', attributes.eshop],
    ['note', attributes.note],
    ['street', attributes.street],
    ['houseNumber', attributes.houseNumber],
    ['city', attributes.city],
    ['zip', attributes.zip],
  ];

  const body = fields
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([tag, value]) => {
      let serialized = String(value);
      if (tag === 'value' || tag === 'cod') {
        serialized = Number(value).toFixed(2);
      } else if (tag === 'weight') {
        serialized = Number(value).toFixed(3);
      }
      return `<${tag}>${escapeXml(serialized)}</${tag}>`;
    })
    .join('');

  return `<packetAttributes>${body}</packetAttributes>`;
}

/** Wraps an inner XML fragment into the method element with the API password. */
export function buildMethodXml(
  method: string,
  apiPassword: string,
  inner: string,
): string {
  return (
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<${method}>` +
    `<apiPassword>${escapeXml(apiPassword)}</apiPassword>` +
    inner +
    `</${method}>`
  );
}

export interface ParsedPacketaResponse {
  ok: boolean;
  result?: unknown;
  fault?: string;
  message?: string;
  attributeFaults: Array<{ name: string; fault: string }>;
  raw: Record<string, unknown>;
}

/**
 * Parses the Packeta XML envelope. Faults are returned as data so the client
 * can map them into a typed `PacketaError` without depending on XML details.
 */
export function parsePacketaResponse(xml: string): ParsedPacketaResponse {
  let parsed: unknown;
  try {
    parsed = parser.parse(xml);
  } catch (error) {
    throw new Error(
      `Packeta returned a response that is not valid XML: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  const root = isRecord(parsed) ? parsed : {};
  const response = isRecord(root.response) ? root.response : null;

  if (!response) {
    throw new Error('Packeta response is missing the <response> element.');
  }

  if (toStr(response.status).toLowerCase() !== 'ok') {
    return {
      ok: false,
      fault: toStr(response.fault) || 'UnknownFault',
      message: toStr(response.string) || toStr(response.fault) || 'Packeta error',
      attributeFaults: normalizeAttributeFaults(response.detail),
      raw: response,
    };
  }

  return {
    ok: true,
    result: response.result ?? '',
    attributeFaults: [],
    raw: response,
  };
}

/** Collects `{ name, fault }` pairs from any shape of the fault detail tree. */
export function normalizeAttributeFaults(
  value: unknown,
): Array<{ name: string; fault: string }> {
  const found: Array<{ name: string; fault: string }> = [];
  const seen = new Set<unknown>();

  const walk = (node: unknown): void => {
    if (node === null || node === undefined || seen.has(node)) return;
    if (typeof node !== 'object') return;
    seen.add(node);

    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }

    const record = node as Record<string, unknown>;
    const name = record.name;
    const fault = record.fault;

    if (
      (typeof name === 'string' || typeof name === 'number') &&
      typeof fault === 'string' &&
      !isRecord(fault)
    ) {
      found.push({ name: String(name), fault });
    }

    for (const child of Object.values(record)) {
      if (typeof child === 'object' && child !== null && !Array.isArray(child)) {
        walk(child);
      } else if (Array.isArray(child)) {
        walk(child);
      }
    }
  };

  walk(value);
  return found;
}

export function parsePacketIdDetail(
  result: unknown,
): { id: string; barcode: string; barcodeText: string } {
  const record = isRecord(result) ? result : {};
  const id = toStr(record.id);
  if (!id) {
    throw new Error('Packeta did not return a packet id.');
  }
  const barcode = toStr(record.barcode) || `Z${id}`;
  return {
    id,
    barcode,
    barcodeText: toStr(record.barcodeText) || barcode,
  };
}

function findBase64(value: unknown, depth = 0): string | null {
  if (depth > 4 || value === null || value === undefined) return null;
  if (typeof value === 'string') {
    return value.trim() ? value.trim() : null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findBase64(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (isRecord(value)) {
    for (const key of ['pdf', 'label', 'base64', 'data', 'content']) {
      const found = findBase64(value[key], depth + 1);
      if (found) return found;
    }
    for (const child of Object.values(value)) {
      const found = findBase64(child, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/** Decodes the base64 PDF returned by `packetLabelPdf`. */
export function parseLabelPdf(result: unknown): Buffer {
  const base64 = findBase64(result);
  if (!base64) {
    throw new Error('Packeta did not return a label PDF.');
  }
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length === 0) {
    throw new Error('Packeta returned an empty label PDF.');
  }
  return buffer;
}

export function parseStatusRecord(result: unknown): PacketaCurrentStatus {
  const record = isRecord(result) ? result : {};
  const base: PacketaStatusRecord = {
    dateTime: toStr(record.dateTime),
    statusCode: toInt(record.statusCode),
    codeText: toStr(record.codeText),
    statusText: toStr(record.statusText),
    branchId: toInt(record.branchId),
    destinationBranchId: toInt(record.destinationBranchId),
    externalTrackingCode: toStr(record.externalTrackingCode) || null,
  };

  return {
    ...base,
    isReturning: toBool(record.isReturning),
    storedUntil: toStr(record.storedUntil) || null,
    carrierId: toNullableInt(record.carrierId),
    carrierName: toStr(record.carrierName) || null,
  };
}

/** Normalizes the widget validate endpoint response. */
export function parseValidateResponse(json: unknown): PacketaValidatePoint {
  if (!isRecord(json)) {
    return { isValid: false, errors: [{ code: 'InvalidResponse' }] };
  }

  const point = isRecord(json.point) ? json.point : null;
  const address = point && isRecord(point.address) ? point.address : null;

  const errors = Array.isArray(json.errors)
    ? json.errors
        .filter(isRecord)
        .map((error) => ({
          code: toStr(error.code),
          description: toStr(error.description) || undefined,
        }))
        .filter((error) => error.code)
    : undefined;

  return {
    isValid: toBool(json.isValid),
    point: point
      ? {
          name: toStr(point.name) || undefined,
          group: toStr(point.group) || undefined,
          carrierId: toStr(point.carrierId) || undefined,
          country: toStr(point.country) || undefined,
          address: address
            ? {
                street: toStr(address.street) || undefined,
                city: toStr(address.city) || undefined,
                zip: toStr(address.zip) || undefined,
                country: toStr(address.country) || undefined,
              }
            : undefined,
        }
      : undefined,
    errors,
  };
}

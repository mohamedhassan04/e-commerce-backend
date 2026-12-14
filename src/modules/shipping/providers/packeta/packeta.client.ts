import { Injectable, Logger } from '@nestjs/common';
import { PacketaConfig } from './packeta.config';
import { PacketaError } from './packeta.errors';
import {
  buildMethodXml,
  parseLabelPdf,
  parsePacketIdDetail,
  parsePacketaResponse,
  parseStatusRecord,
  parseValidateResponse,
  serializePacketAttributes,
} from './packeta.mapper';
import {
  PacketaCurrentStatus,
  PacketaPacketAttributes,
  PacketaValidatePoint,
} from './packeta.types';
import {
  PaymentMethod,
  ShippingMethod,
  isPickupShippingMethod,
} from '../../enums/shipping.enums';

interface RequestOptions {
  /** Idempotent calls may be retried safely; createPacket must never be. */
  retryable: boolean;
  timeoutMs?: number;
}

const MAX_RESPONSE_BYTES = 15 * 1024 * 1024;
const MAX_ATTEMPTS = 3;
const RETRYABLE_API_FAULTS = new Set([
  'NotSupportedFault',
  'ExternalGatewayFault',
  'TryAgainLaterFault',
]);

@Injectable()
export class PacketaClient {
  private readonly logger = new Logger(PacketaClient.name);

  constructor(private readonly config: PacketaConfig) {}

  async createPacket(
    attributes: PacketaPacketAttributes,
  ): Promise<{ id: string; barcode: string; barcodeText: string }> {
    const result = await this.requestXml(
      'createPacket',
      serializePacketAttributes(attributes),
      { retryable: false },
    );
    return parsePacketIdDetail(result);
  }

  async packetAttributesValid(
    attributes: PacketaPacketAttributes,
  ): Promise<void> {
    await this.requestXml(
      'packetAttributesValid',
      serializePacketAttributes(attributes),
      { retryable: true },
    );
  }

  async packetLabelPdf(
    packetId: string,
    format: string,
    offset = 0,
  ): Promise<Buffer> {
    const result = await this.requestXml(
      'packetLabelPdf',
      `<packetId>${this.escapeId(packetId)}</packetId>` +
        `<format>${this.escapeId(format)}</format>` +
        `<offset>${Math.max(0, Math.trunc(offset))}</offset>`,
      { retryable: true, timeoutMs: 60_000 },
    );
    return parseLabelPdf(result);
  }

  async packetStatus(packetId: string): Promise<PacketaCurrentStatus> {
    const result = await this.requestXml(
      'packetStatus',
      `<packetId>${this.escapeId(packetId)}</packetId>`,
      { retryable: true },
    );
    return parseStatusRecord(result);
  }

  async cancelPacket(packetId: string): Promise<void> {
    // Not retried: a lost response after a successful cancel would make the
    // second call fail with "not allowed" and hide the real state.
    await this.requestXml(
      'cancelPacket',
      `<packetId>${this.escapeId(packetId)}</packetId>`,
      { retryable: false },
    );
  }

  async validatePickupPoint(
    pointId: string,
    method: ShippingMethod,
    weightKg: number,
  ): Promise<PacketaValidatePoint> {
    if (!isPickupShippingMethod(method)) {
      throw new PacketaError(
        'NotPickupMethod',
        'Pickup point validation is only available for pickup methods.',
        'config',
      );
    }

    const body = {
      apiKey: this.config.apiKey,
      point: { id: pointId },
      options: {
        country: 'cz',
        weight: Number(weightKg.toFixed(3)),
        cashOnDelivery: false,
        vendors: [
          method === ShippingMethod.PACKETA_ZBOX
            ? { country: 'cz', group: 'zbox' }
            : { country: 'cz' },
        ],
      },
    };

    let response: Response;
    try {
      response = await fetch(this.config.widgetValidateUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Language': 'cs',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.config.requestTimeoutMs),
        redirect: 'error',
      });
    } catch (error) {
      throw this.toNetworkError(error);
    }

    const text = await response.text();
    if (!response.ok) {
      throw new PacketaError(
        'WidgetValidationRejected',
        `Pickup point validation failed (HTTP ${response.status}).`,
        'api',
        [],
      );
    }

    try {
      return parseValidateResponse(JSON.parse(text));
    } catch (error) {
      if (error instanceof PacketaError) throw error;
      throw new PacketaError(
        'InvalidWidgetResponse',
        'Pickup point validation returned an unreadable response.',
        'api',
      );
    }
  }

  private async requestXml(
    method: string,
    inner: string,
    options: RequestOptions,
  ): Promise<unknown> {
    if (!this.config.apiPassword) {
      throw new PacketaError(
        'MissingApiPassword',
        'PACKETA_API_PASSWORD is not configured.',
        'config',
      );
    }

    const attempts = options.retryable ? MAX_ATTEMPTS : 1;
    let lastError: PacketaError | null = null;

    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        return await this.requestOnce(method, inner, options.timeoutMs);
      } catch (error) {
        const packetaError =
          error instanceof PacketaError
            ? error
            : this.toNetworkError(error);

        lastError = packetaError;
        const canRetry =
          options.retryable &&
          attempt < attempts &&
          (packetaError.kind === 'network' ||
            packetaError.kind === 'timeout' ||
            RETRYABLE_API_FAULTS.has(packetaError.fault));

        if (!canRetry) throw packetaError;

        await this.sleep(250 * 2 ** (attempt - 1));
      }
    }

    throw lastError ?? new PacketaError('RequestFailed', 'Packeta request failed.');
  }

  private async requestOnce(
    method: string,
    inner: string,
    timeoutMs?: number,
  ): Promise<unknown> {
    const startedAt = Date.now();
    const body = buildMethodXml(method, this.config.apiPassword, inner);

    let response: Response;
    try {
      response = await fetch(this.config.restUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml; charset=utf-8',
          Accept: 'text/xml',
        },
        body,
        signal: AbortSignal.timeout(timeoutMs ?? this.config.requestTimeoutMs),
        redirect: 'error',
      });
    } catch (error) {
      throw this.toNetworkError(error);
    }

    const text = await response.text();
    this.logger.debug(
      `Packeta ${method} -> HTTP ${response.status} in ${Date.now() - startedAt} ms`,
    );

    if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
      throw new PacketaError(
        'ResponseTooLarge',
        'Packeta returned a response that is too large.',
        'api',
      );
    }

    if (response.status === 429 || response.status >= 500) {
      throw new PacketaError(
        'HttpError',
        `Packeta is temporarily unavailable (HTTP ${response.status}).`,
        'network',
      );
    }

    if (!response.ok) {
      throw new PacketaError(
        'HttpError',
        `Packeta rejected the request (HTTP ${response.status}).`,
        'api',
      );
    }

    const parsed = parsePacketaResponse(text);
    if (!parsed.ok) {
      this.logger.warn(
        `Packeta ${method} fault ${parsed.fault}${
          parsed.attributeFaults.length
            ? ` (${parsed.attributeFaults.map((f) => f.name).join(', ')})`
            : ''
        }`,
      );
      throw new PacketaError(
        parsed.fault,
        parsed.message,
        'api',
        parsed.attributeFaults,
      );
    }

    return parsed.result;
  }

  private toNetworkError(error: unknown): PacketaError {
    const name =
      error && typeof error === 'object' && 'name' in error
        ? String((error as { name?: unknown }).name)
        : '';
    const message =
      error instanceof Error ? error.message : 'Packeta request failed.';

    if (name === 'TimeoutError' || name === 'AbortError') {
      return new PacketaError(
        'Timeout',
        'Packeta did not respond in time.',
        'timeout',
      );
    }

    return new PacketaError('NetworkError', message, 'network');
  }

  private escapeId(value: string): string {
    return String(value).replace(/[<>&'"]/g, '');
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Used by the order service to ensure checkout cannot request COD. */
  get codEnabled(): boolean {
    return false;
  }

  get paymentMethod(): PaymentMethod {
    return PaymentMethod.CARD;
  }
}

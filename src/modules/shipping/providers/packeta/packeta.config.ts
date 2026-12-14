import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Single place that owns the Packeta configuration.
 *
 * The API password is a server-only secret: it must never be sent to the
 * browser, logged, or exposed in Swagger examples.
 */
@Injectable()
export class PacketaConfig {
  constructor(private readonly config: ConfigService) {}

  private str(key: string, fallback = ''): string {
    const value = this.config.get<string>(key);
    return value === undefined || value === null || value === ''
      ? fallback
      : value;
  }

  private num(key: string, fallback: number): number {
    const value = Number(this.config.get<string>(key));
    return Number.isFinite(value) ? value : fallback;
  }

  private bool(key: string, fallback = false): boolean {
    const value = this.config.get<string>(key);
    if (value === undefined || value === null || value === '') return fallback;
    return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
  }

  get enabled(): boolean {
    return this.bool('PACKETA_ENABLED', false);
  }

  get dryRun(): boolean {
    return this.bool('PACKETA_DRY_RUN', false);
  }

  get apiKey(): string {
    return this.str('PACKETA_API_KEY');
  }

  get apiPassword(): string {
    return this.str('PACKETA_API_PASSWORD');
  }

  get senderIndication(): string {
    return this.str('PACKETA_SENDER_INDICATION');
  }

  get restUrl(): string {
    return this.str('PACKETA_REST_URL', 'https://www.zasilkovna.cz/api/rest');
  }

  get widgetValidateUrl(): string {
    return this.str(
      'PACKETA_WIDGET_VALIDATE_URL',
      'https://widget.packeta.com/v6/pps/api/widget/v1/validate',
    );
  }

  get labelFormat(): string {
    return this.str('PACKETA_LABEL_FORMAT', 'A6 on A6');
  }

  get homeCarrierId(): string {
    return this.str('PACKETA_HOME_CARRIER_ID', '106');
  }

  get maxPickupWeightKg(): number {
    return this.num('PACKETA_MAX_PICKUP_WEIGHT_KG', 15);
  }

  get maxHomeWeightKg(): number {
    return this.num('PACKETA_MAX_HOME_WEIGHT_KG', 30);
  }

  get pricePickupPoint(): number {
    return this.num('PACKETA_PRICE_PICKUP_POINT', 59);
  }

  get priceZbox(): number {
    return this.num('PACKETA_PRICE_ZBOX', 49);
  }

  get priceHome(): number {
    return this.num('PACKETA_PRICE_HOME', 99);
  }

  get freeShippingAbove(): number {
    return this.num('PACKETA_FREE_SHIPPING_ABOVE', 0);
  }

  get defaultItemWeightGrams(): number {
    return this.num('PACKETA_DEFAULT_ITEM_WEIGHT_GRAMS', 500);
  }

  get maxDispatchAttempts(): number {
    return this.num('PACKETA_MAX_DISPATCH_ATTEMPTS', 5);
  }

  get requestTimeoutMs(): number {
    return this.num('PACKETA_REQUEST_TIMEOUT_MS', 20000);
  }

  /** Fails fast with an explicit message when the feature is switched on without credentials. */
  assertReady(): void {
    if (!this.enabled) return;
    const missing: string[] = [];
    if (!this.apiKey) missing.push('PACKETA_API_KEY');
    if (!this.apiPassword) missing.push('PACKETA_API_PASSWORD');
    if (!this.senderIndication) missing.push('PACKETA_SENDER_INDICATION');
    if (missing.length) {
      throw new Error(
        `Packeta is enabled but the following variables are missing: ${missing.join(', ')}`,
      );
    }
  }
}

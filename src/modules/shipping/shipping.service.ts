import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PacketaConfig } from './providers/packeta/packeta.config';
import { PacketaClient } from './providers/packeta/packeta.client';
import { PacketaError } from './providers/packeta/packeta.errors';
import { PacketaPacketAttributes } from './providers/packeta/packeta.types';
import { OrderShipment } from './entities/order-shipment.entity';
import { ShipmentEvent } from './entities/shipment-event.entity';
import { Order } from '../order/entities/order.entity';
import { OrderStatus } from 'src/shared/enum/enum.type';
import { apiError, ErrorCode } from 'src/shared/errors/error-codes';
import { OrderStatusUpdatedEvent } from '../order/events/order-status-updated.event';
import {
  PACKETA_DELIVERED_STATUS_CODE,
  PACKETA_RETURNING_STATUS_CODES,
  PaymentMethod,
  ShipmentStatus,
  ShippingMethod,
  isPickupShippingMethod,
} from './enums/shipping.enums';

export interface PickupPointSnapshot {
  id: string;
  name: string;
  street: string;
  city: string;
  zip: string;
  pointType: string;
  carrierId: string | null;
  carrierPointId: string | null;
}

export interface ResolvedShippingMethod {
  id: ShippingMethod;
  price: number;
  requiresPickupPoint: boolean;
  maxWeightKg: number;
}

export interface ResolvedShipping {
  method: ShippingMethod;
  price: number;
  pickupPoint: PickupPointSnapshot | null;
}

const RETRY_BACKOFF_MINUTES = [1, 5, 15, 60, 360];
const STUCK_CREATING_MINUTES = 10;

@Injectable()
export class ShippingService {
  private readonly logger = new Logger(ShippingService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: PacketaConfig,
    private readonly client: PacketaClient,
    private readonly eventEmitter: EventEmitter2,
    @InjectRepository(OrderShipment)
    private readonly shipmentRepo: Repository<OrderShipment>,
    @InjectRepository(ShipmentEvent)
    private readonly eventRepo: Repository<ShipmentEvent>,
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,
  ) {}

  /* ───────────────────────── Public catalogue ───────────────────────── */

  getOptions(): {
    methods: ResolvedShippingMethod[];
    currency: string;
    freeAbove: number | null;
    enabled: boolean;
  } {
    return {
      methods: [
        {
          id: ShippingMethod.PACKETA_PICKUP_POINT,
          price: this.config.pricePickupPoint,
          requiresPickupPoint: true,
          maxWeightKg: this.config.maxPickupWeightKg,
        },
        {
          id: ShippingMethod.PACKETA_ZBOX,
          price: this.config.priceZbox,
          requiresPickupPoint: true,
          maxWeightKg: this.config.maxPickupWeightKg,
        },
        {
          id: ShippingMethod.PACKETA_HOME,
          price: this.config.priceHome,
          requiresPickupPoint: false,
          maxWeightKg: this.config.maxHomeWeightKg,
        },
      ],
      currency: 'CZK',
      freeAbove: this.config.freeShippingAbove > 0 ? this.config.freeShippingAbove : null,
      enabled: this.config.enabled,
    };
  }

  isPickup(method: ShippingMethod): boolean {
    return isPickupShippingMethod(method);
  }

  priceFor(method: ShippingMethod, itemsTotal: number): number {
    const freeAbove = this.config.freeShippingAbove;
    if (freeAbove > 0 && itemsTotal >= freeAbove) return 0;

    switch (method) {
      case ShippingMethod.PACKETA_PICKUP_POINT:
        return roundMoney(this.config.pricePickupPoint);
      case ShippingMethod.PACKETA_ZBOX:
        return roundMoney(this.config.priceZbox);
      case ShippingMethod.PACKETA_HOME:
        return roundMoney(this.config.priceHome);
      default:
        throw new BadRequestException(apiError(ErrorCode.SHIPPING_METHOD_INVALID));
    }
  }

  maxWeightFor(method: ShippingMethod): number {
    return this.isPickup(method)
      ? this.config.maxPickupWeightKg
      : this.config.maxHomeWeightKg;
  }

  calculateWeightKg(
    entries: Array<{ weightGrams?: number | null; quantity: number }>,
  ): number {
    const grams = entries.reduce((sum, entry) => {
      const unit =
        Number(entry.weightGrams) > 0
          ? Number(entry.weightGrams)
          : this.config.defaultItemWeightGrams;
      return sum + unit * Math.max(1, Number(entry.quantity) || 1);
    }, 0);
    const kg = Math.max(0.1, grams / 1000);
    return Math.round(kg * 1000) / 1000;
  }

  assertWeightAllowed(method: ShippingMethod, weightKg: number): void {
    const max = this.maxWeightFor(method);
    if (weightKg > max) {
      throw new BadRequestException(
        apiError(ErrorCode.SHIPPING_WEIGHT_TOO_HIGH, {
          max,
          weight: weightKg,
        }),
      );
    }
  }

  /* ─────────────────────── Pickup point validation ──────────────────── */

  async validatePickupPoint(
    method: ShippingMethod,
    pickupPointId: string,
    weightKg = 1,
  ): Promise<PickupPointSnapshot> {
    if (!this.isPickup(method)) {
      throw new BadRequestException(apiError(ErrorCode.SHIPPING_METHOD_INVALID));
    }
    if (!pickupPointId || !/^\d{1,7}$/.test(pickupPointId)) {
      throw new BadRequestException(
        apiError(ErrorCode.SHIPPING_PICKUP_POINT_REQUIRED),
      );
    }
    if (!this.config.apiKey) {
      throw new BadRequestException(apiError(ErrorCode.SHIPPING_UNAVAILABLE));
    }

    let validation;
    try {
      validation = await this.client.validatePickupPoint(
        pickupPointId,
        method,
        weightKg,
      );
    } catch (error) {
      this.logger.warn(
        `Pickup point validation failed for ${pickupPointId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      throw new BadRequestException(
        apiError(ErrorCode.SHIPPING_UNAVAILABLE),
      );
    }

    if (!validation.isValid || !validation.point) {
      const codes = new Set((validation.errors ?? []).map((e) => e.code));
      const code = codes.has('InvalidWeight')
        ? ErrorCode.SHIPPING_WEIGHT_TOO_HIGH
        : codes.has('NotFound')
          ? ErrorCode.SHIPPING_PICKUP_POINT_INVALID
          : ErrorCode.SHIPPING_PICKUP_POINT_UNAVAILABLE;

      throw new BadRequestException(
        apiError(code, codes.size ? { reason: [...codes].join(', ') } : undefined),
      );
    }

    const country = (
      validation.point.address?.country ||
      validation.point.country ||
      'cz'
    ).toLowerCase();
    if (country !== 'cz') {
      throw new BadRequestException(
        apiError(ErrorCode.SHIPPING_PICKUP_POINT_INVALID),
      );
    }

    return {
      id: pickupPointId,
      name: validation.point.name ?? '',
      street: validation.point.address?.street ?? '',
      city: validation.point.address?.city ?? '',
      zip: validation.point.address?.zip ?? '',
      pointType: validation.point.group === 'zbox' ? 'zbox' : 'internal',
      carrierId: validation.point.carrierId ?? null,
      carrierPointId: null,
    };
  }

  async resolveForCheckout(input: {
    method: ShippingMethod;
    pickupPointId?: string | null;
    weightKg: number;
    itemsTotal: number;
  }): Promise<ResolvedShipping> {
    this.assertWeightAllowed(input.method, input.weightKg);
    const price = this.priceFor(input.method, input.itemsTotal);

    if (!this.isPickup(input.method)) {
      return { method: input.method, price, pickupPoint: null };
    }

    const pickupPoint = await this.validatePickupPoint(
      input.method,
      input.pickupPointId ?? '',
      input.weightKg,
    );
    return { method: input.method, price, pickupPoint };
  }

  /* ───────────────────────── Order lifecycle ────────────────────────── */

  /** Queues the packet after an admin confirms the order. No HTTP here. */
  async onOrderConfirmed(orderId: string): Promise<void> {
    if (!this.config.enabled) {
      this.logger.warn(
        `Order ${orderId} was confirmed but PACKETA_ENABLED is false; shipment stays awaiting confirmation.`,
      );
      return;
    }

    const result = await this.shipmentRepo
      .createQueryBuilder()
      .update(OrderShipment)
      .set({
        status: ShipmentStatus.PENDING,
        nextRetryAt: new Date(),
        lastErrorCode: null,
        lastErrorMessage: null,
      })
      .where('order_id = :orderId', { orderId })
      .andWhere('status = :status', {
        status: ShipmentStatus.AWAITING_CONFIRMATION,
      })
      .execute();

    if (result.affected) {
      this.logger.log(`Order ${orderId} confirmed; shipment queued.`);
    }
  }

  async onOrderCancelled(orderId: string): Promise<void> {
    const shipment = await this.shipmentRepo.findOne({
      where: { order: { id: orderId } },
    });
    if (!shipment) return;

    if (
      shipment.status === ShipmentStatus.AWAITING_CONFIRMATION ||
      shipment.status === ShipmentStatus.PENDING ||
      shipment.status === ShipmentStatus.FAILED ||
      shipment.status === ShipmentStatus.DRY_RUN
    ) {
      const previousStatus = shipment.status;
      shipment.status = ShipmentStatus.CANCELLED;
      shipment.nextRetryAt = null;
      await this.shipmentRepo.save(shipment);
      this.logger.log(
        `Shipment for order ${orderId} was ${previousStatus} and is now CANCELLED (no Packeta packet exists).`,
      );
      return;
    }

    // The packet may exist in Packeta; never hide that from the admin.
    if (shipment.status === ShipmentStatus.UNKNOWN) {
      shipment.nextRetryAt = null;
      await this.shipmentRepo.save(shipment);
      this.logger.error(
        `Order ${orderId} was cancelled while the Packeta packet state is unknown; verify the packet in the Packeta client section.`,
      );
      return;
    }

    if (
      shipment.status === ShipmentStatus.CREATED &&
      shipment.packetaPacketId
    ) {
      try {
        await this.cancelPacket(orderId);
        this.logger.log(
          `Packeta packet ${shipment.packetaPacketId} was cancelled because order ${orderId} was cancelled.`,
        );
      } catch (error) {
        this.logger.error(
          `Order ${orderId} was cancelled but Packeta packet ${shipment.packetaPacketId} could not be cancelled automatically; cancel it manually in the Packeta client section. ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
      return;
    }

    if (shipment.status === ShipmentStatus.CREATED) {
      // Defensive: a CREATED row without a packet id has no external parcel.
      shipment.status = ShipmentStatus.CANCELLED;
      shipment.nextRetryAt = null;
      await this.shipmentRepo.save(shipment);
    }
  }

  /* ───────────────────────── Admin operations ───────────────────────── */

  async findByOrderId(orderId: string): Promise<OrderShipment> {
    const shipment = await this.shipmentRepo
      .createQueryBuilder('shipment')
      .leftJoinAndSelect('shipment.order', 'order')
      .leftJoinAndSelect('order.items', 'items')
      .leftJoinAndSelect('items.productVariant', 'variant')
      .leftJoinAndSelect('variant.product', 'product')
      .leftJoinAndSelect('order.shippingAddress', 'shippingAddress')
      .leftJoin('order.user', 'user')
      .addSelect(['user.id', 'user.firstName', 'user.lastName', 'user.email'])
      .where('order.id = :orderId', { orderId })
      .getOne();

    if (!shipment) {
      throw new NotFoundException(apiError(ErrorCode.SHIPMENT_NOT_FOUND));
    }

    shipment.events = await this.eventRepo.find({
      where: { shipment: { id: shipment.id } },
      order: { occurredAt: 'DESC' },
      take: 50,
    });

    return shipment;
  }

  async retry(orderId: string): Promise<OrderShipment> {
    const shipment = await this.findByOrderId(orderId);
    const orderStatus = shipment.order?.status;

    if (orderStatus !== OrderStatus.CONFIRMED && orderStatus !== OrderStatus.SHIPPED) {
      throw new ConflictException(
        apiError(ErrorCode.SHIPMENT_ORDER_NOT_CONFIRMED),
      );
    }

    if (
      ![
        ShipmentStatus.AWAITING_CONFIRMATION,
        ShipmentStatus.FAILED,
        ShipmentStatus.UNKNOWN,
        ShipmentStatus.PENDING,
      ].includes(shipment.status)
    ) {
      throw new ConflictException(
        apiError(ErrorCode.SHIPMENT_NOT_RETRYABLE, {
          status: shipment.status,
        }),
      );
    }

    shipment.status = ShipmentStatus.PENDING;
    shipment.nextRetryAt = new Date();
    shipment.attempts = 0;
    shipment.lastErrorCode = null;
    shipment.lastErrorMessage = null;
    await this.shipmentRepo.save(shipment);

    return this.findByOrderId(orderId);
  }

  async getLabel(orderId: string): Promise<Buffer> {
    const shipment = await this.findByOrderId(orderId);

    const stored = await this.shipmentRepo.findOne({
      where: { id: shipment.id },
      select: { id: true, labelPdf: true },
    });
    if (stored?.labelPdf?.length) return stored.labelPdf;

    if (!shipment.packetaPacketId) {
      throw new NotFoundException(apiError(ErrorCode.SHIPMENT_LABEL_UNAVAILABLE));
    }

    const pdf = await this.client.packetLabelPdf(
      shipment.packetaPacketId,
      this.config.labelFormat,
      0,
    );
    shipment.labelPdf = pdf;
    await this.shipmentRepo.update(shipment.id, { labelPdf: pdf });
    return pdf;
  }

  async cancelPacket(orderId: string): Promise<OrderShipment> {
    const shipment = await this.findByOrderId(orderId);

    if (
      shipment.status === ShipmentStatus.CANCELLED ||
      shipment.status === ShipmentStatus.RETURNED
    ) {
      return shipment;
    }

    if (!shipment.packetaPacketId) {
      shipment.status = ShipmentStatus.CANCELLED;
      shipment.nextRetryAt = null;
      await this.shipmentRepo.save(shipment);
      return shipment;
    }

    if (shipment.status !== ShipmentStatus.CREATED) {
      throw new ConflictException(
        apiError(ErrorCode.SHIPMENT_CANCEL_NOT_ALLOWED),
      );
    }

    await this.shipmentRepo.update(shipment.id, {
      status: ShipmentStatus.CANCELLING,
    });

    try {
      await this.client.cancelPacket(shipment.packetaPacketId);
    } catch (error) {
      await this.shipmentRepo.update(shipment.id, {
        status: ShipmentStatus.CREATED,
      });
      if (
        error instanceof PacketaError &&
        error.fault === 'CancelNotAllowedFault'
      ) {
        throw new ConflictException(
          apiError(ErrorCode.SHIPMENT_CANCEL_NOT_ALLOWED),
        );
      }
      throw error;
    }

    await this.shipmentRepo.update(shipment.id, {
      status: ShipmentStatus.CANCELLED,
      nextRetryAt: null,
    });
    return this.findByOrderId(orderId);
  }

  async syncTrackingForOrder(orderId: string): Promise<OrderShipment> {
    const shipment = await this.findByOrderId(orderId);
    if (!shipment.packetaPacketId) {
      throw new NotFoundException(apiError(ErrorCode.SHIPMENT_NOT_FOUND));
    }
    await this.syncOne(shipment.id);
    return this.findByOrderId(orderId);
  }

  /* ───────────────────────── Outbox dispatching ─────────────────────── */

  async dispatchPending(limit = 5): Promise<number> {
    if (!this.config.enabled) return 0;

    await this.recoverStuckCreations();

    const now = new Date();
    const claimedIds = await this.dataSource.transaction(async (manager) => {
      const rows = await manager
        .createQueryBuilder(OrderShipment, 'shipment')
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .where('shipment.status = :status', { status: ShipmentStatus.PENDING })
        .andWhere(
          '(shipment.next_retry_at IS NULL OR shipment.next_retry_at <= :now)',
          { now },
        )
        .orderBy('shipment.createdAt', 'ASC')
        .take(limit)
        .getMany();

      if (!rows.length) return [];

      for (const row of rows) {
        row.status = ShipmentStatus.CREATING;
        row.attempts += 1;
      }
      await manager.save(OrderShipment, rows);
      return rows.map((row) => row.id);
    });

    for (const id of claimedIds) {
      await this.processShipment(id);
    }
    return claimedIds.length;
  }

  private async recoverStuckCreations(): Promise<void> {
    await this.shipmentRepo
      .createQueryBuilder()
      .update(OrderShipment)
      .set({
        status: ShipmentStatus.UNKNOWN,
        lastErrorCode: 'CreationInterrupted',
        lastErrorMessage:
          'The worker stopped while createPacket was in flight; verify the packet in the Packeta client section.',
        nextRetryAt: null,
      })
      .where('status = :status', { status: ShipmentStatus.CREATING })
      .andWhere(
        `updatedAt < now() - interval '${STUCK_CREATING_MINUTES} minutes'`,
      )
      .execute();
  }

  private async processShipment(shipmentId: string): Promise<void> {
    const shipment = await this.loadShipmentForDispatch(shipmentId);
    if (!shipment || shipment.status !== ShipmentStatus.CREATING) return;

    // The order may have been cancelled after the row was claimed.
    if (shipment.order?.status === OrderStatus.CANCELLED) {
      shipment.status = ShipmentStatus.CANCELLED;
      shipment.nextRetryAt = null;
      await this.shipmentRepo.save(shipment);
      this.logger.log(
        `Skipped Packeta packet creation for order ${shipment.order.orderNumber}: the order was cancelled.`,
      );
      return;
    }

    const attributes = this.buildPacketAttributes(shipment);
    const audit = {
      number: attributes.number,
      addressId: attributes.addressId,
      weight: attributes.weight,
      value: attributes.value,
      cod: attributes.cod,
      method: shipment.method,
    };

    if (this.config.dryRun) {
      this.logger.log(
        `[DRY RUN] Packeta createPacket for order ${shipment.order.orderNumber}: ${JSON.stringify(audit)}`,
      );
      shipment.status = ShipmentStatus.DRY_RUN;
      shipment.requestPayload = audit;
      await this.shipmentRepo.save(shipment);
      return;
    }

    try {
      const detail = await this.client.createPacket(attributes);
      shipment.packetaPacketId = detail.id;
      shipment.packetaBarcode = detail.barcode;
      shipment.status = ShipmentStatus.CREATED;
      shipment.nextRetryAt = null;
      shipment.lastErrorCode = null;
      shipment.lastErrorMessage = null;
      shipment.requestPayload = audit;
      shipment.responsePayload = {
        id: detail.id,
        barcode: detail.barcode,
        barcodeText: detail.barcodeText,
      };
      await this.shipmentRepo.save(shipment);

      // If the order was cancelled while createPacket was in flight, remove the
      // new packet immediately instead of leaving a parcel for a cancelled order.
      const currentOrder = await this.orderRepo.findOne({
        where: { id: shipment.order.id },
        select: ['id', 'status'],
      });
      if (currentOrder?.status === OrderStatus.CANCELLED) {
        try {
          await this.cancelPacket(shipment.order.id);
          this.logger.warn(
            `Order ${shipment.order.orderNumber} was cancelled while its Packeta packet was being created; the packet was cancelled.`,
          );
        } catch (cancelError) {
          this.logger.error(
            `Order ${shipment.order.orderNumber} was cancelled but packet ${detail.barcode} could not be cancelled automatically: ${
              cancelError instanceof Error ? cancelError.message : String(cancelError)
            }`,
          );
        }
        return;
      }

      await this.fetchLabelBestEffort(shipment);
      this.logger.log(
        `Created Packeta packet ${detail.barcode} for order ${shipment.order.orderNumber}.`,
      );
    } catch (error) {
      await this.handleDispatchError(shipment, error, audit);
    }
  }

  private async handleDispatchError(
    shipment: OrderShipment,
    error: unknown,
    audit: Record<string, unknown>,
  ): Promise<void> {
    const packetaError =
      error instanceof PacketaError
        ? error
        : new PacketaError(
            'UnknownError',
            error instanceof Error ? error.message : String(error),
            'api',
          );

    shipment.requestPayload = audit;
    shipment.lastErrorCode = packetaError.fault;
    shipment.lastErrorMessage = truncate(packetaError.message, 2000);

    // A timeout on createPacket is ambiguous: a parcel may exist. Never retry.
    if (packetaError.isAmbiguousForCreation) {
      shipment.status = ShipmentStatus.UNKNOWN;
      shipment.nextRetryAt = null;
      this.logger.error(
        `Packeta createPacket is in an unknown state for order ${shipment.order.orderNumber}: ${packetaError.message}`,
      );
      await this.shipmentRepo.save(shipment);
      return;
    }

    // Do not schedule retries for an order that was cancelled mid-flight.
    const currentOrder = await this.orderRepo.findOne({
      where: { id: shipment.order.id },
      select: ['id', 'status'],
    });
    if (currentOrder?.status === OrderStatus.CANCELLED) {
      shipment.status = ShipmentStatus.CANCELLED;
      shipment.nextRetryAt = null;
      await this.shipmentRepo.save(shipment);
      return;
    }

    const retryable =
      packetaError.kind === 'network' ||
      packetaError.kind === 'timeout' ||
      packetaError.fault === 'NotSupportedFault' ||
      packetaError.fault === 'ExternalGatewayFault';

    if (retryable && shipment.attempts < this.config.maxDispatchAttempts) {
      const minutes =
        RETRY_BACKOFF_MINUTES[
          Math.min(shipment.attempts - 1, RETRY_BACKOFF_MINUTES.length - 1)
        ] ?? 360;
      shipment.status = ShipmentStatus.PENDING;
      shipment.nextRetryAt = new Date(Date.now() + minutes * 60_000);
      await this.shipmentRepo.save(shipment);
      this.logger.warn(
        `Packeta createPacket failed for order ${shipment.order.orderNumber}; retrying in ${minutes} min (attempt ${shipment.attempts}).`,
      );
      return;
    }

    shipment.status = ShipmentStatus.FAILED;
    shipment.nextRetryAt = null;
    await this.shipmentRepo.save(shipment);
    this.logger.error(
      `Packeta createPacket failed permanently for order ${shipment.order.orderNumber}: ${packetaError.fault} - ${packetaError.message}`,
    );
  }

  private async fetchLabelBestEffort(shipment: OrderShipment): Promise<void> {
    if (!shipment.packetaPacketId) return;
    try {
      const pdf = await this.client.packetLabelPdf(
        shipment.packetaPacketId,
        this.config.labelFormat,
        0,
      );
      shipment.labelPdf = pdf;
      await this.shipmentRepo.update(shipment.id, { labelPdf: pdf });
    } catch (error) {
      this.logger.warn(
        `Packet ${shipment.packetaPacketId} was created but its label could not be fetched: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /* ─────────────────────────── Tracking sync ───────────────────────── */

  async syncTrackingBatch(limit = 50): Promise<number> {
    if (!this.config.enabled) return 0;

    const rows = await this.shipmentRepo.find({
      where: { status: ShipmentStatus.CREATED },
      order: { trackingSyncedAt: 'ASC' },
      take: limit,
    });

    let synced = 0;
    for (const row of rows) {
      if (!row.packetaPacketId) continue;
      try {
        await this.syncOne(row.id);
        synced += 1;
      } catch (error) {
        this.logger.warn(
          `Tracking sync failed for shipment ${row.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    return synced;
  }

  private async syncOne(shipmentId: string): Promise<void> {
    const shipment = await this.loadShipmentForDispatch(shipmentId);
    if (!shipment?.packetaPacketId) return;

    const status = await this.client.packetStatus(shipment.packetaPacketId);
    const now = new Date();
    const changed =
      shipment.lastStatusCode === null ||
      shipment.lastStatusCode !== status.statusCode;

    if (changed) {
      await this.eventRepo
        .createQueryBuilder()
        .insert()
        .into(ShipmentEvent)
        .values({
          shipment: { id: shipment.id },
          statusCode: status.statusCode,
          codeText: truncate(status.codeText || String(status.statusCode), 64),
          statusText: truncate(status.statusText || '', 255),
          branchId: status.branchId || null,
          destinationBranchId: status.destinationBranchId || null,
          externalTrackingCode: status.externalTrackingCode
            ? truncate(status.externalTrackingCode, 64)
            : null,
          occurredAt: status.dateTime ? new Date(status.dateTime) : now,
        })
        .orIgnore()
        .execute();
    }

    shipment.lastStatusCode = status.statusCode;
    shipment.lastStatusText = truncate(status.statusText || '', 255);
    shipment.trackingSyncedAt = now;

    if (PACKETA_RETURNING_STATUS_CODES.includes(status.statusCode)) {
      shipment.status = ShipmentStatus.RETURNED;
      shipment.nextRetryAt = null;
      await this.shipmentRepo.save(shipment);
      this.logger.error(
        `Packet ${shipment.packetaPacketId} (order ${shipment.order.orderNumber}) is returning to sender: ${status.statusText}.`,
      );
      return;
    }

    await this.shipmentRepo.save(shipment);

    if (
      status.statusCode === PACKETA_DELIVERED_STATUS_CODE &&
      shipment.order?.status !== OrderStatus.DELIVERED
    ) {
      await this.markOrderDelivered(shipment.order);
    }
  }

  private async markOrderDelivered(order: Order): Promise<void> {
    await this.orderRepo.update(order.id, {
      status: OrderStatus.DELIVERED,
      deliveredAt: new Date(),
      guestTrackingTokenHash: null,
      guestTrackingRevokedAt: new Date(),
    });

    this.emitOrderStatusUpdated(order.id, OrderStatus.DELIVERED, order);
  }

  private emitOrderStatusUpdated(
    orderId: string,
    status: OrderStatus,
    order: Order,
  ): void {
    const recipientEmail = order.user?.email || order.guestEmail;
    if (!recipientEmail) return;

    const customerName = order.user
      ? `${order.user.firstName} ${order.user.lastName}`
      : [order.guestFirstName, order.guestLastName].filter(Boolean).join(' ');

    try {
      this.eventEmitter.emit(
        'order.status.updated',
        new OrderStatusUpdatedEvent(orderId, recipientEmail, {
          language: order.emailLanguage ?? 'en',
          ref: order.orderNumber,
          clientName: customerName,
          status,
        }),
      );
    } catch (error) {
      this.logger.error(
        `Failed to dispatch delivered email for order ${orderId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  /* ──────────────────────────── Helpers ────────────────────────────── */

  private loadShipmentForDispatch(
    shipmentId: string,
  ): Promise<OrderShipment | null> {
    return this.shipmentRepo
      .createQueryBuilder('shipment')
      .leftJoinAndSelect('shipment.order', 'order')
      .leftJoinAndSelect('order.items', 'items')
      .leftJoinAndSelect('items.productVariant', 'variant')
      .leftJoinAndSelect('variant.product', 'product')
      .leftJoinAndSelect('order.shippingAddress', 'shippingAddress')
      .leftJoin('order.user', 'user')
      .addSelect(['user.id', 'user.firstName', 'user.lastName', 'user.email'])
      .where('shipment.id = :shipmentId', { shipmentId })
      .getOne();
  }

  private buildPacketAttributes(shipment: OrderShipment): PacketaPacketAttributes {
    const order = shipment.order;
    const address = order.shippingAddress;
    const firstName = sanitizePacketaName(
      order.user?.firstName || order.guestFirstName || '',
    );
    const lastName = sanitizePacketaName(
      order.user?.lastName || order.guestLastName || '',
    );

    const attributes: PacketaPacketAttributes = {
      number: (order.orderNumber || '').replace(/[^A-Za-z0-9]/g, ''),
      name: firstName || 'Zakaznik',
      surname: lastName || 'Mamolej',
      email: order.user?.email || order.guestEmail || undefined,
      phone: normalizePhone(address?.phoneNumber),
      addressId: this.isPickup(shipment.method)
        ? shipment.pickupPointId ?? ''
        : this.config.homeCarrierId,
      currency: 'CZK',
      cod: 0,
      value: roundMoney(Number(shipment.declaredValue) || Number(order.total) || 0),
      weight: Math.max(0.1, Number(shipment.weightKg) || 0.1),
      eshop: this.config.senderIndication || undefined,
    };

    if (!this.isPickup(shipment.method) && address) {
      attributes.street = address.street;
      attributes.houseNumber = address.streetNumber;
      attributes.city = address.city;
      attributes.zip = address.zipCode;
    }

    return attributes;
  }

  /** Creates the shipment row inside the order transaction. */
  buildShipmentEntity(
    manager: EntityManager,
    order: Order,
    input: {
      method: ShippingMethod;
      pickupPoint: PickupPointSnapshot | null;
      weightKg: number;
      declaredValue: number;
    },
  ): OrderShipment {
    return manager.create(OrderShipment, {
      order,
      method: input.method,
      status: ShipmentStatus.AWAITING_CONFIRMATION,
      pickupPointId: input.pickupPoint?.id ?? null,
      pickupPointName: input.pickupPoint?.name ?? null,
      pickupPointStreet: input.pickupPoint?.street ?? null,
      pickupPointCity: input.pickupPoint?.city ?? null,
      pickupPointZip: input.pickupPoint?.zip ?? null,
      pointType: input.pickupPoint?.pointType ?? null,
      carrierId: input.pickupPoint?.carrierId ?? null,
      carrierPointId: input.pickupPoint?.carrierPointId ?? null,
      weightKg: input.weightKg,
      codAmount: 0,
      declaredValue: input.declaredValue,
      currency: 'CZK',
      attempts: 0,
    });
  }

  get paymentMethod(): PaymentMethod {
    return PaymentMethod.CARD;
  }
}

function roundMoney(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

export function sanitizePacketaName(value: string): string {
  return (value ?? '')
    .replace(/[^\p{L}\p{N} ,.'\-&()]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 32);
}

export function normalizePhone(value: string | null | undefined): string | undefined {
  const raw = (value ?? '').trim();
  if (!raw) return undefined;

  const digits = raw.replace(/\D/g, '');
  if (!digits) return undefined;

  if (digits.length === 9) return `+420${digits}`;
  if (digits.startsWith('420') && digits.length === 12) return `+${digits}`;
  if (digits.startsWith('00420') && digits.length === 14) {
    return `+${digits.slice(2)}`;
  }
  return `+${digits}`;
}

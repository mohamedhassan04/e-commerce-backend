import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { Order } from './entities/order.entity';
import { OrderItem } from './entities/order-item.entity';
import { OrderShippingAddress } from './entities/order-shipping-address.entity';
import { OrderInvoice } from './entities/order-invoice.entity';
import { ProductVariant } from 'src/modules/product/entities/product-variant.entity';
import { Product } from 'src/modules/product/entities/product.entity';
import { Address } from 'src/modules/users/entities/address.entity';
import { PhoneNumber } from 'src/modules/users/entities/phone-number.entity';
import { Users } from 'src/modules/users/entities/user.entity';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { BulkUpdateOrderStatusDto } from './dto/bulk-update-order-status.dto';
import { ValidateCartStockDto } from './dto/validate-cart-stock.dto';
import { ProductQueryDto } from 'src/shared/dto/pagination-query.dto';
import { OrderQueryDto } from './dto/order-query.dto';
import { generateOrderNumber, applyDiscount } from 'src/shared/utils/utils';
import { normalizeCzechCity } from 'src/shared/utils/czech-city';
import { OrderCreatedEvent } from './events/order-created.event';
import { OrderStatusUpdatedEvent } from './events/order-status-updated.event';
import { OrderStatusUpdateEmailData } from 'src/shared/send-mail/templates/order-status-update';
import { OrderAdminEmailData } from 'src/shared/send-mail/templates/order-admin';
import { ContentTranslationService } from 'src/shared/node/content-translation.service';
import { OrderStatus } from 'src/shared/enum/enum.type';
import { apiError, ErrorCode } from 'src/shared/errors/error-codes';
import {
  createInvoiceNumber,
  formatInvoiceDate,
  formatInvoiceMoney,
  InvoiceData,
} from 'src/shared/send-mail/invoice-data';
import { InvoicePdfService } from 'src/shared/send-mail/invoice-pdf.service';
import { ShippingService } from 'src/modules/shipping/shipping.service';
import {
  PaymentMethod,
  ShippingMethod,
  isPickupShippingMethod,
} from 'src/modules/shipping/enums/shipping.enums';
import { OrderShipment } from 'src/modules/shipping/entities/order-shipment.entity';
import {
  StockService,
  type OrderItemAllocationView,
} from 'src/modules/stock/stock.service';

@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name);

  constructor(
    private readonly _dataSource: DataSource,
    @InjectRepository(Order)
    private readonly _orderRepo: Repository<Order>,
    @InjectRepository(OrderInvoice)
    private readonly invoiceRepo: Repository<OrderInvoice>,
    private readonly eventEmitter: EventEmitter2,
    private readonly _translationService: ContentTranslationService,
    private readonly configService: ConfigService,
    private readonly invoicePdfService: InvoicePdfService,
    private readonly shippingService: ShippingService,
    private readonly stockService: StockService,
  ) {}

  private createGuestTrackingUrl(token: string): string {
    const configuredFrontendUrl =
      this.configService.get<string>('FRONTEND_PATH');
    if (!configuredFrontendUrl) {
      throw new Error(
        'FRONTEND_PATH must be configured for guest order tracking.',
      );
    }
    const frontendBase = new URL(configuredFrontendUrl);
    const isDevelopment =
      this.configService.get<string>('MODE') === 'DEV' &&
      this.configService.get<string>('NODE_ENV') !== 'production';
    const isLocalHost =
      frontendBase.hostname === 'localhost' ||
      frontendBase.hostname === '127.0.0.1' ||
      frontendBase.hostname === '::1';
    if (frontendBase.protocol !== 'https:' && !(isDevelopment && isLocalHost)) {
      throw new Error(
        'Guest tracking requires an HTTPS frontend URL outside development.',
      );
    }
    if (!isDevelopment && isLocalHost) {
      throw new Error(
        'FRONTEND_PATH must use the public domain outside development.',
      );
    }

    const trackingUrl = new URL('/guest-order', frontendBase);
    trackingUrl.hash = token;
    return trackingUrl.toString();
  }

  private revokeGuestTracking(order: Order, status: OrderStatus): void {
    if (order.guestTrackingTokenHash && status === OrderStatus.DELIVERED) {
      order.guestTrackingTokenHash = null;
      order.guestTrackingRevokedAt = new Date();
    }
  }

  private async attachOrderProductTranslations(
    orders: Order[],
  ): Promise<Order[]> {
    const products = orders
      .flatMap((order) => order.items ?? [])
      .map((item) => item.productVariant?.product)
      .filter((product): product is Product => Boolean(product));
    if (!products.length) return orders;

    const translatedProducts = await this._translationService.attach(
      'product',
      [...new Map(products.map((product) => [product.id, product])).values()],
    );
    const productsById = new Map(
      translatedProducts.map((product) => [product.id, product]),
    );

    for (const order of orders) {
      for (const item of order.items ?? []) {
        const product = item.productVariant?.product;
        if (product) {
          item.productVariant.product = productsById.get(product.id) ?? product;
        }
      }
    }
    return orders;
  }

  /**
   * Adds the FIFO carton/lot source of each order item. Only used for admin
   * responses so customers never see internal warehouse carton locations.
   */
  private async attachOrderItemAllocations(orders: Order[]): Promise<void> {
    const items = orders.flatMap((order) => order.items ?? []);
    if (!items.length) return;

    const allocationsByItem = await this.stockService.getOrderItemAllocations(
      items.map((item) => item.id),
    );
    for (const item of items) {
      (
        item as OrderItem & { allocations?: OrderItemAllocationView[] }
      ).allocations = allocationsByItem.get(item.id) ?? [];
    }
  }

  private async buildInvoiceData(
    order: Order,
    customerName: string | null,
    recipientEmail: string | null,
  ): Promise<InvoiceData> {
    const products = (order.items ?? [])
      .map((item) => item.productVariant?.product)
      .filter((product): product is Product => Boolean(product));
    const translatedProducts = await this._translationService.attach(
      'product',
      [...new Map(products.map((product) => [product.id, product])).values()],
    );
    const productsById = new Map(
      translatedProducts.map((product) => [product.id, product]),
    );
    const address = order.shippingAddress;
    let itemsTotal = 0;
    const items = (order.items ?? []).map((item) => {
      const unit = Number(item.price) || 0;
      itemsTotal += unit * item.quantity;
      const product = item.productVariant?.product;
      const productName = product
        ? productsById.get(product.id)?.translations?.cz?.name || product.name
        : null;

      return {
        code: item.productVariant?.sku || '[TODO: kód produktu]',
        description: productName
          ? `${productName} ${item.productVariant?.size || ''}`.trim()
          : item.productVariant?.size || '[TODO: název produktu]',
        quantity: item.quantity,
        unitPrice: formatInvoiceMoney(unit),
        lineTotal: formatInvoiceMoney(unit * item.quantity),
        vat: '[TODO: sazba a částka DPH]',
      };
    });

    return {
      number: createInvoiceNumber(order.orderNumber, order.createdAt),
      issueDate: formatInvoiceDate(order.createdAt),
      supplyDate: '[TODO: datum dodání / uskutečnění zdanitelného plnění]',
      dueDate: '[TODO: datum splatnosti]',
      paymentMethod: this.paymentMethodLabel(order.paymentMethod),
      paymentReference: '[TODO: variabilní symbol]',
      vatStatus: '[TODO: ověřit plátcovství DPH]',
      seller: {
        name: 'Zitouna Trade s.r.o.',
        address: 'Školská 689/20, Nové Město, 110 00 Praha 1, Česká republika',
        ico: '30043468',
        dic: '[TODO: ověřit DIČ]',
        registry: 'Zapsána u Městského soudu v Praze, oddíl C, vložka 456373',
        email: 'info@mamolej.cz',
        phone: '+420 770 624 062',
        bankAccount: '[TODO: bankovní účet prodávajícího]',
      },
      buyer: {
        name: customerName || '[TODO: jméno kupujícího]',
        address: address
          ? `${address.street} ${address.streetNumber}, ${address.zipCode} ${address.city}`
          : '[TODO: fakturační adresa]',
        email: recipientEmail || '[TODO: email kupujícího]',
        phone: address?.phoneNumber || '[TODO: telefon kupujícího]',
        businessIds: '[TODO: IČO/DIČ kupujícího, pokud je kupujícím firma]',
      },
      items,
      itemsTotal: formatInvoiceMoney(itemsTotal),
      shipping: this.shippingLabel(order),
      totalDue: formatInvoiceMoney(Number(order.total)),
    };
  }

  private paymentMethodLabel(method: PaymentMethod | null | undefined): string {
    switch (method) {
      case PaymentMethod.CARD:
        return 'Platba kartou online';
      default:
        return '[TODO: způsob úhrady]';
    }
  }

  private shippingLabel(order: Order): string {
    const price = formatInvoiceMoney(Number(order.shippingPrice) || 0);
    switch (order.shippingMethod) {
      case ShippingMethod.PACKETA_PICKUP_POINT:
        return `Packeta - výdejní místo (${price})`;
      case ShippingMethod.PACKETA_ZBOX:
        return `Packeta - Z-BOX (${price})`;
      case ShippingMethod.PACKETA_HOME:
        return `Packeta - doručení domů (${price})`;
      default:
        return `Doprava (${price})`;
    }
  }

  // @desc Create a new order
  // @route POST /order
  async createOrder(createOrderDto: CreateOrderDto, userId: string | null) {
    const isGuest = !userId;

    if (isGuest) {
      if (!createOrderDto.guestEmail) {
        throw new BadRequestException(
          apiError(ErrorCode.ORDER_GUEST_EMAIL_REQUIRED),
        );
      }
      if (!createOrderDto.guestFirstName) {
        throw new BadRequestException(
          apiError(ErrorCode.ORDER_GUEST_FIRST_NAME_REQUIRED),
        );
      }
      if (!createOrderDto.guestLastName) {
        throw new BadRequestException(
          apiError(ErrorCode.ORDER_GUEST_LAST_NAME_REQUIRED),
        );
      }
      if (createOrderDto.addressId) {
        throw new BadRequestException(
          apiError(ErrorCode.ORDER_GUEST_NO_SAVED_ADDRESS),
        );
      }
      if (createOrderDto.phoneNumberId) {
        throw new BadRequestException(
          apiError(ErrorCode.ORDER_GUEST_NO_SAVED_PHONE),
        );
      }
    }

    // Pickup points and Z-BOXes deliver to the branch, so the customer's
    // billing address is optional there (the branch address is used on the
    // invoice when none is chosen). Home delivery always needs an address.
    const requiresAddress =
      createOrderDto.shippingMethod === ShippingMethod.PACKETA_HOME;

    if (
      requiresAddress &&
      !createOrderDto.addressId &&
      !createOrderDto.manualAddress
    ) {
      throw new BadRequestException(apiError(ErrorCode.ORDER_ADDRESS_REQUIRED));
    }

    if (createOrderDto.addressId && createOrderDto.manualAddress) {
      throw new BadRequestException(apiError(ErrorCode.ORDER_ADDRESS_CONFLICT));
    }

    const manualPhoneNumber =
      createOrderDto.phoneNumber ?? createOrderDto.manualAddress?.phoneNumber;

    if (!createOrderDto.phoneNumberId && !manualPhoneNumber) {
      throw new BadRequestException(apiError(ErrorCode.ORDER_PHONE_REQUIRED));
    }

    if (createOrderDto.phoneNumberId && manualPhoneNumber) {
      throw new BadRequestException(apiError(ErrorCode.ORDER_PHONE_CONFLICT));
    }

    const shippingMethod = createOrderDto.shippingMethod;
    const pickupMethod = isPickupShippingMethod(shippingMethod);

    if (pickupMethod && !createOrderDto.pickupPointId) {
      throw new BadRequestException(
        apiError(ErrorCode.SHIPPING_PICKUP_POINT_REQUIRED),
      );
    }
    if (!pickupMethod && createOrderDto.pickupPointId) {
      throw new BadRequestException(
        apiError(ErrorCode.SHIPPING_METHOD_INVALID),
      );
    }

    // Cheap pre-check before opening the transaction: overall weight and the
    // authoritative (server-side) pickup point validation.
    const preloadedVariants = await this._dataSource
      .getRepository(ProductVariant)
      .find({
        where: {
          id: In(createOrderDto.items.map((item) => item.productVariantId)),
        },
        select: ['id', 'weightGrams'],
      });
    const weightByVariant = new Map(
      preloadedVariants.map((variant) => [variant.id, variant.weightGrams]),
    );
    const estimatedWeightKg = this.shippingService.calculateWeightKg(
      createOrderDto.items.map((item) => ({
        weightGrams: weightByVariant.get(item.productVariantId) ?? 0,
        quantity: item.quantity,
      })),
    );
    this.shippingService.assertWeightAllowed(shippingMethod, estimatedWeightKg);

    const pickupPoint = pickupMethod
      ? await this.shippingService.validatePickupPoint(
          shippingMethod,
          createOrderDto.pickupPointId!,
          estimatedWeightKg,
        )
      : null;

    const guestTrackingToken = isGuest
      ? randomBytes(32).toString('base64url')
      : null;
    const guestTrackingExpiresAt = guestTrackingToken
      ? new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
      : null;

    const queryRunner = this._dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    let orderCreatedEvent: OrderCreatedEvent | null = null;

    try {
      let street: string;
      let streetNumber: string;
      let city: string;
      let zipCode: string;
      let phoneNumber: string;

      if (createOrderDto.phoneNumberId) {
        const savedPhoneNumber = await queryRunner.manager.findOne(
          PhoneNumber,
          {
            where: {
              id: createOrderDto.phoneNumberId,
              user: { id: userId },
            },
          },
        );
        if (!savedPhoneNumber) {
          throw new NotFoundException(apiError(ErrorCode.PHONE_NOT_FOUND));
        }
        phoneNumber = savedPhoneNumber.phoneNumber;
      } else {
        phoneNumber = manualPhoneNumber!;
      }

      if (createOrderDto.addressId) {
        const address = await queryRunner.manager.findOne(Address, {
          where: { id: createOrderDto.addressId, user: { id: userId } },
        });
        if (!address) {
          throw new NotFoundException(apiError(ErrorCode.ADDRESS_NOT_FOUND));
        }
        street = address.street;
        streetNumber = address.streetNumber;
        city = address.city;
        zipCode = address.zipCode;
      } else if (createOrderDto.manualAddress) {
        street = createOrderDto.manualAddress.street;
        streetNumber = createOrderDto.manualAddress.streetNumber;
        city = createOrderDto.manualAddress.city;
        zipCode = createOrderDto.manualAddress.zipCode;
      } else {
        // Pickup / Z-BOX without a billing address: use the branch address as
        // the order address so the invoice and admin view stay useful.
        street = pickupPoint?.street ?? '';
        streetNumber = '';
        city = pickupPoint?.city ?? '';
        zipCode = pickupPoint?.zip ?? '';
      }

      // Address city values are regions: always store the full Czech name
      // (never a code like "PHA" or an English name), whatever the site language.
      if (createOrderDto.addressId || createOrderDto.manualAddress) {
        city = normalizeCzechCity(city);
      }

      let total = 0;
      const orderItems: OrderItem[] = [];
      const weightEntries: Array<{ weightGrams: number; quantity: number }> =
        [];
      const stockConsumptions: Array<{
        variant: ProductVariant;
        orderItem: OrderItem;
        quantity: number;
      }> = [];

      for (const item of createOrderDto.items) {
        const variant = await queryRunner.manager
          .createQueryBuilder(ProductVariant, 'variant')
          .innerJoinAndSelect('variant.product', 'product')
          .setLock('pessimistic_write')
          .where('variant.id = :id', { id: item.productVariantId })
          .getOne();

        if (!variant) {
          throw new NotFoundException(
            apiError(ErrorCode.ORDER_VARIANT_NOT_FOUND, {
              id: item.productVariantId,
            }),
          );
        }

        if (variant.stock < item.quantity) {
          throw new BadRequestException(
            apiError(ErrorCode.ORDER_INSUFFICIENT_STOCK, {
              size: variant.size,
              available: variant.stock,
              requested: item.quantity,
            }),
          );
        }

        const originalPrice = Number(variant.price) || 0;
        const unitPrice = applyDiscount(
          originalPrice,
          variant.product?.discountPercent,
        );
        const itemTotal = unitPrice * item.quantity;
        total += itemTotal;
        weightEntries.push({
          weightGrams: variant.weightGrams,
          quantity: item.quantity,
        });

        const orderItem = queryRunner.manager.create(OrderItem, {
          quantity: item.quantity,
          price: unitPrice,
          originalPrice: unitPrice < originalPrice ? originalPrice : null,
          productVariant: variant,
        });
        orderItems.push(orderItem);
        stockConsumptions.push({
          variant,
          orderItem,
          quantity: item.quantity,
        });
      }

      total = Math.round(total * 100) / 100;
      const itemsTotal = total;
      const weightKg = this.shippingService.calculateWeightKg(weightEntries);
      this.shippingService.assertWeightAllowed(shippingMethod, weightKg);
      const shippingPrice = this.shippingService.priceFor(
        shippingMethod,
        itemsTotal,
      );
      const orderTotal = Math.round((itemsTotal + shippingPrice) * 100) / 100;

      const shippingAddress = queryRunner.manager.create(OrderShippingAddress, {
        street,
        streetNumber,
        city,
        zipCode,
        phoneNumber,
      });

      const order = queryRunner.manager.create(Order, {
        orderNumber: await generateOrderNumber(queryRunner),
        total: orderTotal,
        shippingMethod,
        shippingPrice,
        paymentMethod: createOrderDto.paymentMethod ?? PaymentMethod.CARD,
        emailLanguage: createOrderDto.language ?? 'en',
        user: userId ? { id: userId } : null,
        guestEmail: isGuest ? createOrderDto.guestEmail : null,
        guestFirstName: isGuest ? createOrderDto.guestFirstName : null,
        guestLastName: isGuest ? createOrderDto.guestLastName : null,
        guestTrackingTokenHash: guestTrackingToken
          ? createHash('sha256').update(guestTrackingToken).digest('hex')
          : null,
        guestTrackingExpiresAt,
        guestTrackingRevokedAt: null,
        shippingAddress,
      });

      await queryRunner.manager.save(Order, order);

      // Persist the items explicitly so their generated ids are available to
      // the FIFO stock allocations (cascade inserts do not hydrate the ids on
      // the original instances).
      for (const orderItem of orderItems) {
        orderItem.order = { id: order.id } as Order;
      }
      await queryRunner.manager.save(OrderItem, orderItems);
      order.items = orderItems;

      // Consume stock FIFO after the order items exist so each carton/lot
      // allocation can reference its order item and be restored on cancel.
      for (const consumption of stockConsumptions) {
        await this.stockService.consumeForOrder(
          queryRunner.manager,
          consumption.variant,
          consumption.quantity,
          {
            orderId: order.id,
            orderItemId: consumption.orderItem.id,
            orderNumber: order.orderNumber,
          },
        );
      }

      const shipment = this.shippingService.buildShipmentEntity(
        queryRunner.manager,
        order,
        {
          method: shippingMethod,
          pickupPoint,
          weightKg,
          declaredValue: orderTotal,
        },
      );
      await queryRunner.manager.save(OrderShipment, shipment);
      const customer = userId
        ? await queryRunner.manager.findOne(Users, { where: { id: userId } })
        : null;
      const recipientEmail = isGuest
        ? createOrderDto.guestEmail
        : customer?.email;
      const customerName = isGuest
        ? `${createOrderDto.guestFirstName} ${createOrderDto.guestLastName}`
        : customer
          ? `${customer.firstName} ${customer.lastName}`
          : null;
      const invoice = await this.buildInvoiceData(
        order,
        customerName,
        recipientEmail ?? null,
      );
      await queryRunner.manager.save(
        OrderInvoice,
        queryRunner.manager.create(OrderInvoice, {
          invoiceNumber: invoice.number,
          invoiceData: invoice as unknown as Record<string, unknown>,
          order,
        }),
      );

      if (recipientEmail) {
        const emailLanguage = createOrderDto.language ?? 'en';
        const adminData: OrderAdminEmailData = {
          language: emailLanguage,
          ref: order.orderNumber,
        };
        orderCreatedEvent = new OrderCreatedEvent(
          order.id,
          recipientEmail,
          {
            language: emailLanguage,
            ref: order.orderNumber,
            clientName: customerName,
            totalTTC: orderTotal,
            ...(guestTrackingToken
              ? {
                  guestTrackingUrl:
                    this.createGuestTrackingUrl(guestTrackingToken),
                }
              : {}),
          },
          adminData,
        );
      }
      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      if (!(error instanceof HttpException)) {
        this.logger.error(
          `createOrder failed: ${error instanceof Error ? error.stack : String(error)}`,
        );
      }
      throw error;
    } finally {
      await queryRunner.release();
    }

    if (orderCreatedEvent) {
      try {
        this.eventEmitter.emit('order.created', orderCreatedEvent);
      } catch (error) {
        this.logger.error(
          `Failed to dispatch order confirmation email for order ${orderCreatedEvent.orderId}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }

    return {
      message: 'Order placed successfully.',
      HttpStatus: HttpStatus.CREATED,
    };
  }

  async getInvoicePdf(
    orderId: string,
  ): Promise<{ filename: string; content: Buffer }> {
    let storedInvoice = await this.invoiceRepo.findOne({
      where: { order: { id: orderId } },
    });

    if (!storedInvoice) {
      const order = await this._orderRepo
        .createQueryBuilder('order')
        .withDeleted()
        .leftJoinAndSelect('order.items', 'items')
        .leftJoinAndSelect('items.productVariant', 'productVariant')
        .leftJoinAndSelect('productVariant.product', 'product')
        .leftJoinAndSelect('order.shippingAddress', 'shippingAddress')
        .leftJoin('order.user', 'user')
        .addSelect(['user.id', 'user.firstName', 'user.lastName', 'user.email'])
        .where('order.id = :orderId', { orderId })
        .getOne();

      if (!order) {
        throw new NotFoundException(
          apiError(ErrorCode.ORDER_NOT_FOUND, { id: orderId }),
        );
      }

      const customerName = order.user
        ? `${order.user.firstName} ${order.user.lastName}`
        : [order.guestFirstName, order.guestLastName].filter(Boolean).join(' ');
      const invoiceData = await this.buildInvoiceData(
        order,
        customerName || null,
        order.user?.email ?? order.guestEmail,
      );
      storedInvoice = await this.invoiceRepo.save(
        this.invoiceRepo.create({
          invoiceNumber: invoiceData.number,
          invoiceData: invoiceData as unknown as Record<string, unknown>,
          order,
        }),
      );
    }

    const invoiceData = storedInvoice.invoiceData as unknown as InvoiceData;
    return {
      filename: `${storedInvoice.invoiceNumber}.pdf`,
      content: await this.invoicePdfService.createPdf(invoiceData),
    };
  }

  private getInvoiceLinkSecret(): string {
    return (
      this.configService.get<string>('INVOICE_TOKEN_SECRET') ||
      this.configService.get<string>('JWT_SECRET') ||
      'mamolej-invoice'
    );
  }

  /** Builds a public, signed download link for the order invoice PDF. */
  private createInvoiceDownloadUrl(orderId: string): string {
    const expiresAt = Date.now() + 180 * 24 * 60 * 60 * 1000;
    const payload = Buffer.from(`${orderId}.${expiresAt}`).toString(
      'base64url',
    );
    const signature = createHmac('sha256', this.getInvoiceLinkSecret())
      .update(payload)
      .digest('base64url');
    const backendUrl = (
      this.configService.get<string>('BACKEND_URL') || 'http://localhost:8080'
    ).replace(/\/+$/, '');
    const prefix = (this.configService.get<string>('PREFIX') || 'api').replace(
      /^\/+|\/+$/g,
      '',
    );
    const apiBase = backendUrl.endsWith(`/${prefix}`)
      ? backendUrl
      : `${backendUrl}/${prefix}`;
    return `${apiBase}/order/invoice/${payload}.${signature}`;
  }

  private verifyInvoiceToken(token: string): string {
    const invalid = () =>
      new NotFoundException(apiError(ErrorCode.ORDER_NOT_FOUND));
    const [payload, signature] = (token || '').split('.');
    if (!payload || !signature) {
      throw invalid();
    }

    const expected = createHmac('sha256', this.getInvoiceLinkSecret())
      .update(payload)
      .digest('base64url');
    const expectedBuffer = Buffer.from(expected);
    const providedBuffer = Buffer.from(signature);
    if (
      expectedBuffer.length !== providedBuffer.length ||
      !timingSafeEqual(expectedBuffer, providedBuffer)
    ) {
      throw invalid();
    }

    const [orderId, expiresRaw] = Buffer.from(payload, 'base64url')
      .toString('utf8')
      .split('.');
    const expiresAt = Number(expiresRaw);
    if (!orderId || !Number.isFinite(expiresAt) || expiresAt < Date.now()) {
      throw invalid();
    }
    return orderId;
  }

  async getInvoicePdfByToken(
    token: string,
  ): Promise<{ filename: string; content: Buffer }> {
    const orderId = this.verifyInvoiceToken(token);
    return this.getInvoicePdf(orderId);
  }

  /**
   * Enriches a delivered-order status email with the invoice attachment data
   * and a signed download link. Other status emails are returned unchanged.
   */
  async prepareDeliveredEmailData(
    orderId: string,
    data: OrderStatusUpdateEmailData,
  ): Promise<OrderStatusUpdateEmailData> {
    if (data.status !== OrderStatus.DELIVERED) return data;

    let invoice: InvoiceData | undefined;
    try {
      invoice = (await this.getInvoiceDataForEmail(orderId)) ?? undefined;
    } catch (error) {
      this.logger.error(
        `Failed to prepare invoice for delivered order ${data.ref}`,
        error instanceof Error ? error.stack : String(error),
      );
    }

    return {
      ...data,
      ...(invoice ? { invoice } : {}),
      invoiceDownloadUrl: this.createInvoiceDownloadUrl(orderId),
    };
  }

  private async getInvoiceDataForEmail(
    orderId: string,
  ): Promise<InvoiceData | null> {
    const storedInvoice = await this.invoiceRepo.findOne({
      where: { order: { id: orderId } },
    });
    if (storedInvoice) {
      return storedInvoice.invoiceData as unknown as InvoiceData;
    }

    const order = await this._orderRepo
      .createQueryBuilder('order')
      .withDeleted()
      .leftJoinAndSelect('order.items', 'items')
      .leftJoinAndSelect('items.productVariant', 'productVariant')
      .leftJoinAndSelect('productVariant.product', 'product')
      .leftJoinAndSelect('order.shippingAddress', 'shippingAddress')
      .leftJoin('order.user', 'user')
      .addSelect(['user.id', 'user.firstName', 'user.lastName', 'user.email'])
      .where('order.id = :orderId', { orderId })
      .getOne();
    if (!order) return null;

    const customerName = order.user
      ? `${order.user.firstName} ${order.user.lastName}`
      : [order.guestFirstName, order.guestLastName].filter(Boolean).join(' ');
    const invoiceData = await this.buildInvoiceData(
      order,
      customerName || null,
      order.user?.email ?? order.guestEmail,
    );
    await this.invoiceRepo.save(
      this.invoiceRepo.create({
        invoiceNumber: invoiceData.number,
        invoiceData: invoiceData as unknown as Record<string, unknown>,
        order,
      }),
    );
    return invoiceData;
  }

  async validateCartStock(dto: ValidateCartStockDto) {
    const variant = await this._dataSource
      .getRepository(ProductVariant)
      .findOne({
        where: { id: dto.productVariantId },
      });
    if (!variant) {
      throw new NotFoundException(apiError(ErrorCode.ORDER_OPTION_UNAVAILABLE));
    }

    return {
      valid: dto.quantity <= variant.stock,
      availableStock: variant.stock,
    };
  }

  // @desc Get the minimal status for a guest order using its private bearer token
  async getGuestOrderTracking(token: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
      throw new NotFoundException(apiError(ErrorCode.ORDER_TRACKING_INVALID));
    }

    const tokenHash = createHash('sha256').update(token).digest('hex');
    const now = new Date();
    const order = await this._orderRepo
      .createQueryBuilder('order')
      .select([
        'order.orderNumber',
        'order.status',
        'order.createdAt',
        'order.updatedAt',
      ])
      .where('order.guestTrackingTokenHash = :tokenHash', { tokenHash })
      .andWhere('order.guestTrackingExpiresAt > :now', { now })
      .andWhere('order.user_id IS NULL')
      .andWhere('order.guestTrackingRevokedAt IS NULL')
      .andWhere('order.status NOT IN (:...closedStatuses)', {
        closedStatuses: [OrderStatus.DELIVERED],
      })
      .getOne();

    if (!order) {
      throw new NotFoundException(apiError(ErrorCode.ORDER_TRACKING_INVALID));
    }

    return {
      message: 'Guest order status retrieved successfully.',
      data: {
        orderNumber: order.orderNumber,
        status: order.status,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
      },
    };
  }

  // @desc Get user orders with pagination
  // @route GET /order/my-orders
  async findUserOrders(userId: string, query: ProductQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 10;
    const skip = (page - 1) * limit;

    // Paginate on the orders table only. Joining one-to-many relations in a
    // getManyAndCount() query forces TypeORM to build a DISTINCT id subquery
    // over the joined rows, and the count query scans every join even though
    // it only needs tb_orders. Fetch the page ids + total first, then load
    // the relations for those few orders.
    const idQuery = this._orderRepo
      .createQueryBuilder('order')
      .select('order.id', 'id')
      .where('order.user_id = :userId', { userId })
      .orderBy('order.createdAt', 'DESC')
      .offset(skip)
      .limit(limit);

    const countQuery = this._orderRepo
      .createQueryBuilder('order')
      .where('order.user_id = :userId', { userId });

    const [idRows, total] = await Promise.all([
      idQuery.getRawMany<{ id: string }>(),
      countQuery.getCount(),
    ]);

    const ids = idRows.map((row) => row.id);
    let data: Order[] = [];
    if (ids.length) {
      const orders = await this._orderRepo
        .createQueryBuilder('order')
        .withDeleted()
        .leftJoinAndSelect('order.items', 'items')
        .leftJoin('items.productVariant', 'productVariant')
        .addSelect(['productVariant.id', 'productVariant.size'])
        .leftJoin('productVariant.product', 'product')
        .addSelect(['product.id', 'product.name'])
        .leftJoinAndSelect('order.shippingAddress', 'shippingAddress')
        .where('order.id IN (:...ids)', { ids })
        .orderBy('order.createdAt', 'DESC')
        .getMany();
      const byId = new Map(orders.map((order) => [order.id, order]));
      data = ids
        .map((id) => byId.get(id))
        .filter((order): order is Order => Boolean(order));
    }
    await this.attachOrderProductTranslations(data);

    return {
      message: 'Orders retrieved successfully.',
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // @desc Get all orders with pagination and filters (admin)
  // @route GET /order/all
  async findAllOrders(query: OrderQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 10;
    const skip = (page - 1) * limit;

    const idQuery = this._orderRepo
      .createQueryBuilder('order')
      .select('order.id', 'id')
      .orderBy('order.createdAt', 'DESC')
      .offset(skip)
      .limit(limit);
    const countQuery = this._orderRepo.createQueryBuilder('order');

    if (query.orderNumber) {
      const orderNumber = `%${query.orderNumber}%`;
      idQuery.andWhere('order.orderNumber ILIKE :orderNumber', { orderNumber });
      countQuery.andWhere('order.orderNumber ILIKE :orderNumber', {
        orderNumber,
      });
    }

    if (query.status) {
      idQuery.andWhere('order.status = :status', { status: query.status });
      countQuery.andWhere('order.status = :status', { status: query.status });
    }

    const [idRows, total] = await Promise.all([
      idQuery.getRawMany<{ id: string }>(),
      countQuery.getCount(),
    ]);

    const ids = idRows.map((row) => row.id);
    let data: Order[] = [];
    if (ids.length) {
      const orders = await this._orderRepo
        .createQueryBuilder('order')
        .withDeleted()
        .leftJoinAndSelect('order.items', 'items')
        .leftJoin('items.productVariant', 'productVariant')
        .addSelect(['productVariant.id', 'productVariant.size'])
        .leftJoin('productVariant.product', 'product')
        .addSelect(['product.id', 'product.name'])
        .leftJoinAndSelect('order.shippingAddress', 'shippingAddress')
        .leftJoinAndSelect('order.shipment', 'shipment')
        .leftJoin('order.user', 'user')
        .addSelect(['user.id', 'user.firstName', 'user.lastName', 'user.email'])
        .where('order.id IN (:...ids)', { ids })
        .orderBy('order.createdAt', 'DESC')
        .getMany();
      const byId = new Map(orders.map((order) => [order.id, order]));
      data = ids
        .map((id) => byId.get(id))
        .filter((order): order is Order => Boolean(order));
    }
    await this.attachOrderProductTranslations(data);
    await this.attachOrderItemAllocations(data);

    return {
      message: 'Orders retrieved successfully.',
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // @desc Get order by ID
  // @route GET /order/:id
  async findOrderById(orderId: string, userId?: string, isAdmin = false) {
    const qb = this._orderRepo
      .createQueryBuilder('order')
      .withDeleted()
      .leftJoinAndSelect('order.items', 'items')
      .leftJoinAndSelect('items.productVariant', 'productVariant')
      .leftJoinAndSelect('productVariant.product', 'product')
      .leftJoinAndSelect('order.shippingAddress', 'shippingAddress')
      .leftJoinAndSelect('order.shipment', 'shipment')
      .leftJoin('order.user', 'user')
      .addSelect(['user.id', 'user.firstName', 'user.lastName', 'user.email'])
      .where('order.id = :orderId', { orderId });

    if (!isAdmin) {
      qb.andWhere('user.id = :userId', { userId });
    }

    const order = await qb.getOne();

    if (!order) {
      throw new NotFoundException(
        apiError(ErrorCode.ORDER_NOT_FOUND, { id: orderId }),
      );
    }

    await this.attachOrderProductTranslations([order]);
    if (isAdmin) {
      await this.attachOrderItemAllocations([order]);
    }

    return {
      message: 'Order retrieved successfully.',
      data: order,
    };
  }

  // @desc Update order status (admin)
  // @route PATCH /order/:id/status
  async updateOrderStatus(orderId: string, dto: UpdateOrderStatusDto) {
    if (dto.status === OrderStatus.CANCELLED) {
      return this.cancelOrder(orderId, null, true);
    }

    const order = await this._orderRepo
      .createQueryBuilder('order')
      .leftJoin('order.user', 'user')
      .addSelect(['user.firstName', 'user.lastName', 'user.email'])
      .where('order.id = :orderId', { orderId })
      .getOne();

    if (!order) {
      throw new NotFoundException(
        apiError(ErrorCode.ORDER_NOT_FOUND, { id: orderId }),
      );
    }

    order.status = dto.status;
    this.revokeGuestTracking(order, dto.status);
    if (dto.status === OrderStatus.DELIVERED) {
      order.deliveredAt = new Date();
    }
    await this._orderRepo.save(order);
    this.emitOrderStatusUpdated(order);
    if (dto.status === OrderStatus.CONFIRMED) {
      await this.shippingService.onOrderConfirmed(order.id);
    }

    return {
      message: 'Order status updated successfully.',
      httpStatus: HttpStatus.OK,
    };
  }

  // @desc Bulk update order status (admin)
  // @route PATCH /order/bulk-status
  async bulkUpdateOrderStatus(dto: BulkUpdateOrderStatusDto) {
    if (dto.status === OrderStatus.CANCELLED) {
      const ids = [...new Set(dto.ids)];
      const ordersToCancel = await this._orderRepo.find({
        where: { id: In(ids) },
      });
      if (ordersToCancel.length !== ids.length) {
        throw new NotFoundException(apiError(ErrorCode.ORDER_NONE_FOUND));
      }

      for (const order of ordersToCancel) {
        await this.cancelOrder(order.id, null, true);
      }

      return {
        message: `${ordersToCancel.length} order(s) cancelled successfully.`,
        httpStatus: HttpStatus.OK,
      };
    }

    const orders = await this._orderRepo
      .createQueryBuilder('order')
      .leftJoin('order.user', 'user')
      .addSelect(['user.firstName', 'user.lastName', 'user.email'])
      .where('order.id IN (:...ids)', { ids: dto.ids })
      .getMany();

    if (orders.length === 0) {
      throw new NotFoundException(apiError(ErrorCode.ORDER_NONE_FOUND));
    }

    for (const order of orders) {
      order.status = dto.status;
      this.revokeGuestTracking(order, dto.status);
      if (dto.status === OrderStatus.DELIVERED) {
        order.deliveredAt = new Date();
      }
    }

    await this._orderRepo.save(orders);

    for (const order of orders) {
      this.emitOrderStatusUpdated(order);
    }

    if (dto.status === OrderStatus.CONFIRMED) {
      for (const order of orders) {
        await this.shippingService.onOrderConfirmed(order.id);
      }
    }

    return {
      message: `${orders.length} order(s) status updated successfully.`,
      httpStatus: HttpStatus.OK,
    };
  }

  private emitOrderStatusUpdated(order: Order): void {
    const recipientEmail = order.user?.email || order.guestEmail;
    if (!recipientEmail) return;

    const customerName = order.user
      ? `${order.user.firstName} ${order.user.lastName}`
      : `${order.guestFirstName} ${order.guestLastName}`;

    try {
      this.eventEmitter.emit(
        'order.status.updated',
        new OrderStatusUpdatedEvent(order.id, recipientEmail, {
          language: order.emailLanguage ?? 'en',
          ref: order.orderNumber,
          clientName: customerName,
          status: order.status,
        }),
      );
    } catch (error) {
      this.logger.error(
        `Failed to dispatch order status update email for order ${order.id}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  // @desc Cancel an order at any stage
  // @route PATCH /order/:id/cancel
  async cancelOrder(orderId: string, userId: string | null, isAdmin = false) {
    const query = this._orderRepo
      .createQueryBuilder('order')
      .withDeleted()
      .leftJoinAndSelect('order.items', 'items')
      .leftJoinAndSelect('items.productVariant', 'productVariant')
      .leftJoin('order.user', 'user')
      .addSelect(['user.id', 'user.firstName', 'user.lastName', 'user.email'])
      .where('order.id = :orderId', { orderId });
    if (!isAdmin) {
      query.andWhere('user.id = :userId', { userId });
    }
    const order = await query.getOne();

    if (!order) {
      throw new NotFoundException(
        apiError(ErrorCode.ORDER_NOT_FOUND, { id: orderId }),
      );
    }

    // Cancelling twice must not restore stock twice.
    if (order.status === OrderStatus.CANCELLED) {
      this.logger.log(
        `Cancel request for order ${order.orderNumber} ignored: already cancelled.`,
      );
      return {
        message: 'Order is already cancelled.',
        httpStatus: HttpStatus.OK,
      };
    }

    const queryRunner = this._dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // Conditional update: only one concurrent request can win the transition.
      const cancellation = await queryRunner.manager
        .createQueryBuilder()
        .update(Order)
        .set({ status: OrderStatus.CANCELLED })
        .where('id = :orderId', { orderId })
        .andWhere('status != :cancelled', {
          cancelled: OrderStatus.CANCELLED,
        })
        .execute();

      if (!cancellation.affected) {
        await queryRunner.rollbackTransaction();
        this.logger.log(
          `Cancel request for order ${order.orderNumber} ignored: already cancelled by a concurrent request.`,
        );
        return {
          message: 'Order is already cancelled.',
          httpStatus: HttpStatus.OK,
        };
      }

      for (const item of order.items) {
        if (!item.productVariant) continue;
        await this.stockService.restoreForOrderItem(queryRunner.manager, {
          orderId: order.id,
          orderItemId: item.id,
          variantId: item.productVariant.id,
          quantity: item.quantity,
          orderNumber: order.orderNumber,
        });
      }

      await queryRunner.commitTransaction();

      order.status = OrderStatus.CANCELLED;
      this.logger.log(
        `Order ${order.orderNumber} (${orderId}) was cancelled by ${
          isAdmin ? 'an admin' : 'the customer'
        }; stock restored for ${order.items.length} line(s).`,
      );
      try {
        await this.shippingService.onOrderCancelled(orderId);
      } catch (shippingError) {
        // The order is already cancelled; never fail the request because the
        // provider-side cleanup failed. The shipment stays visible to the admin.
        this.logger.error(
          `Order ${orderId} was cancelled but shipment cleanup failed: ${
            shippingError instanceof Error
              ? shippingError.message
              : String(shippingError)
          }`,
        );
      }
      this.emitOrderStatusUpdated(order);

      return {
        message: 'Order cancelled successfully.',
        httpStatus: HttpStatus.OK,
      };
    } catch (error) {
      if (queryRunner.isTransactionActive) {
        await queryRunner.rollbackTransaction();
      }
      throw error;
    } finally {
      await queryRunner.release();
    }
  }
}

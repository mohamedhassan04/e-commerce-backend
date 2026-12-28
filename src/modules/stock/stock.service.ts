import {
  BadRequestException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  In,
  Repository,
  SelectQueryBuilder,
} from 'typeorm';
import { ProductVariant } from 'src/modules/product/entities/product-variant.entity';
import { ProductImage } from 'src/modules/product/entities/product-image.entity';
import { ContentTranslationService } from 'src/shared/node/content-translation.service';
import { apiError, ErrorCode } from 'src/shared/errors/error-codes';
import { StockReceipt } from './entities/stock-receipt.entity';
import { StockCarton } from './entities/stock-carton.entity';
import { StockMovement } from './entities/stock-movement.entity';
import { StockAllocation } from './entities/stock-allocation.entity';
import {
  STOCK_LOW_THRESHOLD,
  StockAdjustmentType,
  StockMovementType,
  StockReceiptKind,
  StockStatusFilter,
} from './enums/stock.enums';
import { ReceiveTracedDto } from './dto/receive-traced.dto';
import {
  ReceiveUntracedDto,
  STOCK_QUANTITY_MAX,
} from './dto/receive-untraced.dto';
import { SetStockDto } from './dto/set-stock.dto';
import { CreateAdjustmentDto } from './dto/create-adjustment.dto';
import { StockQueryDto } from './dto/stock-query.dto';

interface OutflowOptions {
  type: StockMovementType;
  note?: string | null;
  details?: string | null;
  orderId?: string | null;
  orderNumber?: string | null;
  orderItemId?: string | null;
  createdById?: string | null;
}

interface UntracedReceiveOptions {
  note?: string | null;
  createdById?: string | null;
  movementType?: StockMovementType;
}

export interface OrderItemAllocationView {
  id: string;
  quantity: number;
  cartonCode: string | null;
  cartonPosition: number | null;
  receiptId: string;
  receiptKind: StockReceiptKind | null;
  supplierInvoiceNumber: string | null;
  invoiceDate: string | null;
  createdAt: Date;
  returnedAt: Date | null;
}

@Injectable()
export class StockService {
  private readonly logger = new Logger(StockService.name);

  constructor(
    private readonly _dataSource: DataSource,
    @InjectRepository(ProductVariant)
    private readonly _variantRepo: Repository<ProductVariant>,
    @InjectRepository(StockReceipt)
    private readonly _receiptRepo: Repository<StockReceipt>,
    @InjectRepository(StockCarton)
    private readonly _cartonRepo: Repository<StockCarton>,
    @InjectRepository(StockMovement)
    private readonly _movementRepo: Repository<StockMovement>,
    @InjectRepository(StockAllocation)
    private readonly _allocationRepo: Repository<StockAllocation>,
    private readonly _translationService: ContentTranslationService,
  ) {}

  /* ───────────────────────── helpers ───────────────────────── */

  private normalizeText(value?: string | null): string | null {
    const trimmed = value?.trim();
    return trimmed ? trimmed : null;
  }

  private summarizeParts(parts: string[], max = 16): string | null {
    if (!parts.length) return null;
    if (parts.length <= max) return parts.join(', ');
    return `${parts.slice(0, max).join(', ')} +${parts.length - max} more`;
  }

  private async runInTransaction<T>(
    manager: EntityManager | undefined,
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    if (manager) return work(manager);
    const queryRunner = this._dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      const result = await work(queryRunner.manager);
      await queryRunner.commitTransaction();
      return result;
    } catch (error) {
      if (queryRunner.isTransactionActive) {
        await queryRunner.rollbackTransaction();
      }
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  private async lockVariant(
    manager: EntityManager,
    variantId: string,
    withDeleted = false,
  ): Promise<ProductVariant> {
    const qb = manager
      .createQueryBuilder(ProductVariant, 'variant')
      .setLock('pessimistic_write')
      .where('variant.id = :variantId', { variantId });
    if (withDeleted) qb.withDeleted();
    const variant = await qb.getOne();
    if (!variant) {
      throw new NotFoundException(
        apiError(ErrorCode.STOCK_VARIANT_NOT_FOUND, { id: variantId }),
      );
    }
    return variant;
  }

  private async recordMovement(
    manager: EntityManager,
    params: {
      variantId: string;
      type: StockMovementType;
      delta: number;
      stockAfter: number;
      receiptId?: string | null;
      orderId?: string | null;
      orderNumber?: string | null;
      note?: string | null;
      details?: string | null;
      createdById?: string | null;
    },
  ): Promise<StockMovement> {
    const details = this.normalizeText(params.details);
    return manager.save(
      StockMovement,
      manager.create(StockMovement, {
        variantId: params.variantId,
        type: params.type,
        quantityDelta: params.delta,
        stockAfter: params.stockAfter,
        receiptId: params.receiptId ?? null,
        orderId: params.orderId ?? null,
        orderNumber: params.orderNumber ?? null,
        note: this.normalizeText(params.note),
        details: details ? details.slice(0, 1000) : null,
        createdById: params.createdById ?? null,
      }),
    );
  }

  private parseInvoiceDate(invoiceDate: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(invoiceDate?.trim() ?? '');
    if (!match) {
      throw new BadRequestException(
        apiError(ErrorCode.STOCK_INVOICE_DATE_INVALID),
      );
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const probe = new Date(year, month - 1, day);
    if (
      probe.getFullYear() !== year ||
      probe.getMonth() !== month - 1 ||
      probe.getDate() !== day
    ) {
      throw new BadRequestException(
        apiError(ErrorCode.STOCK_INVOICE_DATE_INVALID),
      );
    }
    return `${match[1]}-${match[2]}-${match[3]}`;
  }

  private async createUntracedLot(
    manager: EntityManager,
    variantId: string,
    quantity: number,
    receivedAt: Date,
    opts: { note?: string | null; createdById?: string | null } = {},
  ): Promise<StockReceipt> {
    return manager.save(
      StockReceipt,
      manager.create(StockReceipt, {
        variantId,
        kind: StockReceiptKind.UNTRACED,
        supplierInvoiceNumber: null,
        invoiceDate: null,
        receivedAt,
        quantityInitial: quantity,
        quantityRemaining: quantity,
        cartonsCount: null,
        quantityPerCarton: null,
        note: this.normalizeText(opts.note),
        createdById: opts.createdById ?? null,
      }),
    );
  }

  private async createTracedLot(
    manager: EntityManager,
    variantId: string,
    dto: ReceiveTracedDto,
    createdById?: string | null,
  ): Promise<{
    receipt: StockReceipt;
    cartons: StockCarton[];
    details: string;
  }> {
    const invoiceNumber = dto.supplierInvoiceNumber?.trim();
    if (!invoiceNumber) {
      throw new BadRequestException(apiError(ErrorCode.STOCK_INVOICE_REQUIRED));
    }
    // The invoice date is supplied by the admin for the document, but the goods
    // physically enter stock when the receive is created, so that is the FIFO
    // and "received" timestamp.
    const date = this.parseInvoiceDate(dto.invoiceDate);
    const receivedAt = new Date();

    const quantity = Number(dto.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new BadRequestException(apiError(ErrorCode.STOCK_INVALID_CARTONS));
    }

    const hasCartonSizes =
      dto.cartonSizes !== undefined && dto.cartonSizes !== null;
    const hasCartonsCount =
      dto.cartonsCount !== undefined && dto.cartonsCount !== null;
    const hasPerCarton =
      dto.quantityPerCarton !== undefined && dto.quantityPerCarton !== null;

    let cartonsCount: number | null = null;
    let quantityPerCarton: number | null = null;
    let cartonSizes: number[] = [];

    if (hasCartonSizes) {
      if (hasCartonsCount || hasPerCarton) {
        throw new BadRequestException(
          apiError(ErrorCode.STOCK_INVALID_CARTONS),
        );
      }
      if (
        !Array.isArray(dto.cartonSizes) ||
        dto.cartonSizes.length < 1 ||
        dto.cartonSizes.length > 500
      ) {
        throw new BadRequestException(
          apiError(ErrorCode.STOCK_INVALID_CARTONS),
        );
      }
      cartonSizes = dto.cartonSizes.map((size) => Number(size));
      if (
        cartonSizes.some(
          (size) =>
            !Number.isInteger(size) ||
            size < 1 ||
            size > STOCK_QUANTITY_MAX,
        ) ||
        cartonSizes.reduce((sum, size) => sum + size, 0) !== quantity
      ) {
        throw new BadRequestException(
          apiError(ErrorCode.STOCK_INVALID_CARTONS),
        );
      }
      cartonsCount = cartonSizes.length;
      quantityPerCarton = cartonSizes.every((size) => size === cartonSizes[0])
        ? cartonSizes[0]
        : null;
    } else if (hasCartonsCount || hasPerCarton) {
      if (hasCartonsCount !== hasPerCarton) {
        throw new BadRequestException(
          apiError(ErrorCode.STOCK_INVALID_CARTONS),
        );
      }
      cartonsCount = Number(dto.cartonsCount);
      quantityPerCarton = Number(dto.quantityPerCarton);
      if (
        !Number.isInteger(cartonsCount) ||
        !Number.isInteger(quantityPerCarton) ||
        cartonsCount < 1 ||
        cartonsCount > 500 ||
        quantityPerCarton < 1 ||
        cartonsCount * quantityPerCarton !== quantity
      ) {
        throw new BadRequestException(
          apiError(ErrorCode.STOCK_INVALID_CARTONS),
        );
      }
      cartonSizes = Array.from(
        { length: cartonsCount },
        () => quantityPerCarton as number,
      );
    }

    const note = this.normalizeText(dto.note);
    const receipt = await manager.save(
      StockReceipt,
      manager.create(StockReceipt, {
        variantId,
        kind: StockReceiptKind.TRACED,
        supplierInvoiceNumber: invoiceNumber,
        invoiceDate: date,
        receivedAt,
        quantityInitial: quantity,
        quantityRemaining: quantity,
        cartonsCount,
        quantityPerCarton,
        note,
        createdById: createdById ?? null,
      }),
    );

    const cartons: StockCarton[] = [];
    if (cartonsCount && cartonSizes.length > 0) {
      const rows = cartonSizes.map((pieces, index) =>
        manager.create(StockCarton, {
          receiptId: receipt.id,
          variantId,
          code: `CARTON-${String(index + 1).padStart(3, '0')}`,
          position: index + 1,
          quantityInitial: pieces,
          quantityRemaining: pieces,
        }),
      );
      const saved = await manager.save(StockCarton, rows);
      cartons.push(...saved);
    }

    let details = `${invoiceNumber} · ${quantity} pcs`;
    if (cartonsCount && quantityPerCarton !== null) {
      details = `${invoiceNumber} · ${cartonsCount} × ${quantityPerCarton} pcs`;
    } else if (cartonsCount && cartonSizes.length > 0) {
      const shown = cartonSizes.slice(0, 8).join(' + ');
      const more =
        cartonSizes.length > 8
          ? ` + … (${cartonSizes.length - 8} more)`
          : '';
      details = `${invoiceNumber} · ${cartonsCount} cartons: ${shown}${more} pcs`;
    }

    return { receipt, cartons, details };
  }

  /**
   * Deducts `quantity` from the variant's lots in FIFO order: lots are
   * consumed by their received date (oldest first) and, inside a traced lot
   * with cartons, carton by carton. When order information is supplied, an
   * allocation row is written per carton/lot so a cancellation can return
   * the exact pieces back. The variant row must already be locked.
   */
  private async consumeLots(
    manager: EntityManager,
    variant: ProductVariant,
    quantity: number,
    opts: { orderId?: string | null; orderItemId?: string | null } = {},
  ): Promise<string | null> {
    const lots = await manager
      .createQueryBuilder(StockReceipt, 'lot')
      .setLock('pessimistic_write')
      .where('lot.variant_id = :variantId', { variantId: variant.id })
      .andWhere('lot.quantity_remaining > 0')
      .orderBy('lot.received_at', 'ASC')
      .addOrderBy('lot.createdAt', 'ASC')
      .addOrderBy('lot.id', 'ASC')
      .getMany();

    let remaining = quantity;
    const summaries: string[] = [];
    const touchedLots = new Set<StockReceipt>();
    const cartonsToSave: StockCarton[] = [];
    const allocations: StockAllocation[] = [];

    const pushAllocation = (
      lot: StockReceipt,
      carton: StockCarton | null,
      qty: number,
    ) => {
      if (!opts.orderId || !opts.orderItemId) return;
      allocations.push(
        manager.create(StockAllocation, {
          variantId: variant.id,
          receiptId: lot.id,
          cartonId: carton?.id ?? null,
          orderId: opts.orderId,
          orderItemId: opts.orderItemId,
          quantity: qty,
          returnedAt: null,
        }),
      );
    };

    for (const lot of lots) {
      if (remaining <= 0) break;

      if (lot.cartonsCount && lot.cartonsCount > 0) {
        const cartons = await manager
          .createQueryBuilder(StockCarton, 'carton')
          .setLock('pessimistic_write')
          .where('carton.receipt_id = :receiptId', { receiptId: lot.id })
          .andWhere('carton.quantity_remaining > 0')
          .orderBy('carton.position', 'ASC')
          .getMany();

        for (const carton of cartons) {
          if (remaining <= 0) break;
          const take = Math.min(carton.quantityRemaining, remaining);
          if (take <= 0) continue;
          carton.quantityRemaining -= take;
          lot.quantityRemaining -= take;
          remaining -= take;
          touchedLots.add(lot);
          cartonsToSave.push(carton);
          pushAllocation(lot, carton, take);
          summaries.push(`${carton.code} ×${take}`);
        }
      } else {
        const take = Math.min(lot.quantityRemaining, remaining);
        if (take <= 0) continue;
        lot.quantityRemaining -= take;
        remaining -= take;
        touchedLots.add(lot);
        pushAllocation(lot, null, take);
        const label =
          lot.kind === StockReceiptKind.TRACED
            ? (lot.supplierInvoiceNumber ?? 'Invoice')
            : 'Untraced';
        summaries.push(`${label} ×${take}`);
      }
    }

    if (remaining > 0) {
      // The lot ledger should always cover variant.stock. If legacy data ever
      // drifted, consume the remainder as untraced stock instead of failing a
      // valid sale, so the totals stay usable.
      summaries.push(`Untraced ×${remaining}`);
      this.logger.warn(
        `Stock ledger deficit for variant ${variant.id}: ${remaining} pc(s) had no lot and were consumed as untraced stock.`,
      );
    }

    if (touchedLots.size > 0) {
      await manager.save(StockReceipt, [...touchedLots]);
    }
    if (cartonsToSave.length > 0) {
      await manager.save(StockCarton, cartonsToSave);
    }
    if (allocations.length > 0) {
      await manager.save(StockAllocation, allocations);
    }

    return this.summarizeParts(summaries);
  }

  private async outflowLocked(
    manager: EntityManager,
    variant: ProductVariant,
    quantity: number,
    opts: OutflowOptions,
  ): Promise<StockMovement> {
    if (variant.stock < quantity) {
      throw new BadRequestException(
        apiError(ErrorCode.STOCK_INSUFFICIENT, {
          available: variant.stock,
          requested: quantity,
        }),
      );
    }

    const fifoDetails = await this.consumeLots(manager, variant, quantity, {
      orderId: opts.orderId,
      orderItemId: opts.orderItemId,
    });

    variant.stock -= quantity;
    await manager.save(ProductVariant, variant);

    const details = [this.normalizeText(opts.details), fifoDetails]
      .filter(Boolean)
      .join(' · ');

    return this.recordMovement(manager, {
      variantId: variant.id,
      type: opts.type,
      delta: -quantity,
      stockAfter: variant.stock,
      orderId: opts.orderId,
      orderNumber: opts.orderNumber,
      note: opts.note,
      details,
      createdById: opts.createdById,
    });
  }

  private async receiveUntracedLocked(
    manager: EntityManager,
    variant: ProductVariant,
    quantity: number,
    opts: UntracedReceiveOptions = {},
  ): Promise<{ receipt: StockReceipt; cartons: StockCarton[] }> {
    const note = this.normalizeText(opts.note);
    const receipt = await this.createUntracedLot(
      manager,
      variant.id,
      quantity,
      new Date(),
      { note, createdById: opts.createdById },
    );
    variant.stock += quantity;
    await manager.save(ProductVariant, variant);
    await this.recordMovement(manager, {
      variantId: variant.id,
      type: opts.movementType ?? StockMovementType.RECEIPT_UNTRACED,
      delta: quantity,
      stockAfter: variant.stock,
      receiptId: receipt.id,
      note,
      createdById: opts.createdById,
    });
    return { receipt, cartons: [] };
  }

  private async receiveTracedLocked(
    manager: EntityManager,
    variant: ProductVariant,
    dto: ReceiveTracedDto,
    createdById?: string | null,
  ): Promise<{ receipt: StockReceipt; cartons: StockCarton[] }> {
    const { receipt, cartons, details } = await this.createTracedLot(
      manager,
      variant.id,
      dto,
      createdById,
    );
    variant.stock += dto.quantity;
    await manager.save(ProductVariant, variant);
    await this.recordMovement(manager, {
      variantId: variant.id,
      type: StockMovementType.RECEIPT_TRACED,
      delta: dto.quantity,
      stockAfter: variant.stock,
      receiptId: receipt.id,
      note: dto.note,
      details,
      createdById,
    });
    return { receipt, cartons };
  }

  private pickPrimaryImage(images?: ProductImage[]): string | null {
    if (!images?.length) return null;
    const primary = images.find((image) => image.isPrimary);
    return (primary ?? images[0]).url ?? null;
  }

  /* ───────────────────────── queries ───────────────────────── */

  async listVariants(query: StockQueryDto) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 15));
    const skip = (page - 1) * limit;

    const applyFilters = (qb: SelectQueryBuilder<ProductVariant>) => {
      const search = query.search?.trim();
      if (search) {
        qb.andWhere(
          '(product.name ILIKE :search OR variant.size ILIKE :search OR variant.sku ILIKE :search)',
          { search: `%${search}%` },
        );
      }
      if (query.status === StockStatusFilter.LOW) {
        qb.andWhere('variant.stock > 0 AND variant.stock <= :threshold', {
          threshold: STOCK_LOW_THRESHOLD,
        });
      } else if (query.status === StockStatusFilter.OUT) {
        qb.andWhere('variant.stock = 0');
      } else if (query.status === StockStatusFilter.IN) {
        qb.andWhere('variant.stock > 0');
      }
      return qb;
    };

    const idQuery = applyFilters(
      this._variantRepo
        .createQueryBuilder('variant')
        .innerJoin('variant.product', 'product')
        .select('variant.id', 'id')
        .orderBy('product.name', 'ASC')
        .addOrderBy('variant.order', 'ASC')
        .addOrderBy('variant.id', 'ASC')
        .offset(skip)
        .limit(limit),
    );
    const countQuery = applyFilters(
      this._variantRepo
        .createQueryBuilder('variant')
        .innerJoin('variant.product', 'product'),
    );

    const [idRows, total] = await Promise.all([
      idQuery.getRawMany<{ id: string }>(),
      countQuery.getCount(),
    ]);
    const ids = idRows.map((row) => row.id);

    const variants = ids.length
      ? await this._variantRepo
          .createQueryBuilder('variant')
          .innerJoinAndSelect('variant.product', 'product')
          .leftJoinAndSelect('product.images', 'image')
          .where('variant.id IN (:...ids)', { ids })
          .getMany()
      : [];
    const variantsById = new Map(
      variants.map((variant) => [variant.id, variant]),
    );
    const ordered = ids
      .map((id) => variantsById.get(id))
      .filter((variant): variant is ProductVariant => Boolean(variant));

    const uniqueProducts = [
      ...new Map(
        ordered.map((variant) => [variant.product.id, variant.product]),
      ).values(),
    ];
    const translatedProducts = await this._translationService.attach(
      'product',
      uniqueProducts,
    );
    const productsById = new Map(
      translatedProducts.map((product) => [product.id, product]),
    );
    const translationsByProductId = new Map(
      translatedProducts.map((product) => [
        product.id,
        product.translations ?? {},
      ]),
    );

    const [receiptTotals, cartonTotals, globalStats] = await Promise.all([
      ids.length
        ? this._receiptRepo
            .createQueryBuilder('receipt')
            .select('receipt.variant_id', 'variant_id')
            .addSelect(
              "COALESCE(SUM(CASE WHEN receipt.kind = 'UNTRACED' THEN receipt.quantity_remaining ELSE 0 END), 0)",
              'untraced_stock',
            )
            .addSelect(
              "COALESCE(SUM(CASE WHEN receipt.kind = 'TRACED' THEN receipt.quantity_remaining ELSE 0 END), 0)",
              'traced_stock',
            )
            .where('receipt.variant_id IN (:...ids)', { ids })
            .groupBy('receipt.variant_id')
            .getRawMany<{
              variant_id: string;
              untraced_stock: string;
              traced_stock: string;
            }>()
        : Promise.resolve([]),
      ids.length
        ? this._cartonRepo
            .createQueryBuilder('carton')
            .select('carton.variant_id', 'variant_id')
            .addSelect('COUNT(*)', 'total_cartons')
            .addSelect(
              'SUM(CASE WHEN carton.quantity_remaining > 0 THEN 1 ELSE 0 END)',
              'active_cartons',
            )
            .where('carton.variant_id IN (:...ids)', { ids })
            .groupBy('carton.variant_id')
            .getRawMany<{
              variant_id: string;
              total_cartons: string;
              active_cartons: string;
            }>()
        : Promise.resolve([]),
      this.getGlobalStats(),
    ]);

    const receiptByVariant = new Map(
      receiptTotals.map((row) => [row.variant_id, row]),
    );
    const cartonsByVariant = new Map(
      cartonTotals.map((row) => [row.variant_id, row]),
    );

    const data = ordered.map((variant) => {
      const product = productsById.get(variant.product.id) ?? variant.product;
      const receiptRow = receiptByVariant.get(variant.id);
      const cartonRow = cartonsByVariant.get(variant.id);
      return {
        id: variant.id,
        size: variant.size,
        sku: variant.sku,
        price: Number(variant.price),
        stock: variant.stock,
        untracedStock: Number(receiptRow?.untraced_stock ?? 0),
        tracedStock: Number(receiptRow?.traced_stock ?? 0),
        totalCartons: Number(cartonRow?.total_cartons ?? 0),
        activeCartons: Number(cartonRow?.active_cartons ?? 0),
        product: {
          id: product.id,
          name: product.name,
          translations: translationsByProductId.get(product.id) ?? {},
          imageUrl: this.pickPrimaryImage(variant.product.images),
        },
      };
    });

    return {
      message: 'Stock retrieved successfully.',
      HttpStatus: HttpStatus.OK,
      data,
      summary: globalStats,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  private async getGlobalStats() {
    const raw = await this._variantRepo
      .createQueryBuilder('variant')
      .innerJoin('variant.product', 'product')
      .select('COALESCE(SUM(variant.stock), 0)', 'total_units')
      .addSelect('COUNT(*)', 'variants_count')
      .addSelect(
        'SUM(CASE WHEN variant.stock = 0 THEN 1 ELSE 0 END)',
        'out_of_stock_count',
      )
      .addSelect(
        `SUM(CASE WHEN variant.stock > 0 AND variant.stock <= ${STOCK_LOW_THRESHOLD} THEN 1 ELSE 0 END)`,
        'low_stock_count',
      )
      .getRawOne<{
        total_units: string;
        variants_count: string;
        out_of_stock_count: string;
        low_stock_count: string;
      }>();

    return {
      totalUnits: Number(raw?.total_units ?? 0),
      variantsCount: Number(raw?.variants_count ?? 0),
      lowStockCount: Number(raw?.low_stock_count ?? 0),
      outOfStockCount: Number(raw?.out_of_stock_count ?? 0),
      threshold: STOCK_LOW_THRESHOLD,
    };
  }

  async getVariantDetail(variantId: string) {
    const variant = await this._variantRepo
      .createQueryBuilder('variant')
      .innerJoinAndSelect('variant.product', 'product')
      .leftJoinAndSelect('product.images', 'image')
      .where('variant.id = :variantId', { variantId })
      .getOne();

    if (!variant) {
      throw new NotFoundException(
        apiError(ErrorCode.STOCK_VARIANT_NOT_FOUND, { id: variantId }),
      );
    }

    const [translated] = await this._translationService.attach('product', [
      variant.product,
    ]);
    const product = translated ?? variant.product;
    const productTranslations = translated?.translations ?? {};

    const receipts = await this._receiptRepo.find({
      where: { variantId },
      order: { receivedAt: 'ASC', createdAt: 'ASC', id: 'ASC' },
    });

    const cartons = receipts.length
      ? await this._cartonRepo.find({
          where: { receiptId: In(receipts.map((receipt) => receipt.id)) },
          order: { position: 'ASC' },
        })
      : [];
    const cartonsByReceipt = new Map<string, StockCarton[]>();
    for (const carton of cartons) {
      const list = cartonsByReceipt.get(carton.receiptId) ?? [];
      list.push(carton);
      cartonsByReceipt.set(carton.receiptId, list);
    }

    const movements = await this._movementRepo.find({
      where: { variantId },
      order: { createdAt: 'DESC', id: 'DESC' },
      take: 100,
    });

    const untracedStock = receipts
      .filter((receipt) => receipt.kind === StockReceiptKind.UNTRACED)
      .reduce((sum, receipt) => sum + receipt.quantityRemaining, 0);
    const tracedStock = receipts
      .filter((receipt) => receipt.kind === StockReceiptKind.TRACED)
      .reduce((sum, receipt) => sum + receipt.quantityRemaining, 0);

    return {
      message: 'Stock detail retrieved successfully.',
      HttpStatus: HttpStatus.OK,
      data: {
        variant: {
          id: variant.id,
          size: variant.size,
          sku: variant.sku,
          price: Number(variant.price),
          stock: variant.stock,
          product: {
            id: product.id,
            name: product.name,
            translations: productTranslations,
            imageUrl: this.pickPrimaryImage(variant.product.images),
          },
        },
        stock: variant.stock,
        untracedStock,
        tracedStock,
        totalCartons: cartons.length,
        activeCartons: cartons.filter((carton) => carton.quantityRemaining > 0)
          .length,
        receipts: receipts.map((receipt) => ({
          ...receipt,
          cartons: cartonsByReceipt.get(receipt.id) ?? [],
        })),
        movements,
      },
    };
  }

  /* ───────────────────────── mutations ───────────────────────── */

  async receiveUntraced(
    variantId: string,
    dto: ReceiveUntracedDto,
    adminId?: string,
  ) {
    const result = await this.runInTransaction(undefined, async (manager) => {
      const variant = await this.lockVariant(manager, variantId);
      return this.receiveUntracedLocked(manager, variant, dto.quantity, {
        note: dto.note,
        createdById: adminId,
      });
    });
    return {
      message: 'Stock received successfully.',
      HttpStatus: HttpStatus.CREATED,
      data: result,
    };
  }

  async receiveTraced(
    variantId: string,
    dto: ReceiveTracedDto,
    adminId?: string,
  ) {
    const result = await this.runInTransaction(undefined, async (manager) => {
      const variant = await this.lockVariant(manager, variantId);
      return this.receiveTracedLocked(manager, variant, dto, adminId);
    });
    return {
      message: 'Stock received with invoice successfully.',
      HttpStatus: HttpStatus.CREATED,
      data: result,
    };
  }

  /**
   * Sets the variant's total stock to an absolute value without asking for
   * invoice traceability. Increasing stock creates an untraced lot; decreasing
   * stock consumes lots FIFO and is logged as an inventory correction.
   */
  async setStock(
    variantId: string,
    dto: SetStockDto,
    adminId?: string,
    manager?: EntityManager,
  ) {
    return this.runInTransaction(manager, async (m) => {
      const variant = await this.lockVariant(m, variantId);
      const delta = dto.stock - variant.stock;
      if (delta === 0) {
        return {
          message: 'Stock is already at this value.',
          HttpStatus: HttpStatus.OK,
        };
      }
      if (delta > 0) {
        await this.receiveUntracedLocked(m, variant, delta, {
          note: dto.note,
          createdById: adminId,
        });
      } else {
        await this.outflowLocked(m, variant, -delta, {
          type: StockMovementType.ADJUSTMENT_CORRECTION,
          note: this.normalizeText(dto.note) ?? 'Direct stock edit',
          createdById: adminId,
        });
      }
      return {
        message: 'Stock updated successfully.',
        HttpStatus: HttpStatus.OK,
        data: { stock: variant.stock },
      };
    });
  }

  /**
   * Adds stock without invoice traceability (no note required). Used by the
   * stock page "simple add" form and by product create/edit initial stock.
   */
  async addUntraced(
    variantId: string,
    quantity: number,
    opts: { note?: string | null; createdById?: string | null } = {},
    manager?: EntityManager,
  ) {
    return this.runInTransaction(manager, async (m) => {
      const variant = await this.lockVariant(m, variantId);
      return this.receiveUntracedLocked(m, variant, quantity, opts);
    });
  }

  async createAdjustment(
    variantId: string,
    dto: CreateAdjustmentDto,
    adminId?: string,
  ) {
    return this.runInTransaction(undefined, async (manager) => {
      const variant = await this.lockVariant(manager, variantId);
      const note = this.normalizeText(dto.note);

      if (
        dto.type === StockAdjustmentType.LOSS ||
        dto.type === StockAdjustmentType.DAMAGE
      ) {
        const qty = Number(dto.quantity);
        if (!dto.quantity || !Number.isInteger(qty) || qty < 1) {
          throw new BadRequestException(
            apiError(ErrorCode.STOCK_INVALID_ADJUSTMENT),
          );
        }
        await this.outflowLocked(manager, variant, qty, {
          type:
            dto.type === StockAdjustmentType.LOSS
              ? StockMovementType.ADJUSTMENT_LOSS
              : StockMovementType.ADJUSTMENT_DAMAGE,
          note,
          createdById: adminId,
        });
        return {
          message: 'Stock adjustment saved successfully.',
          HttpStatus: HttpStatus.OK,
          data: { stock: variant.stock },
        };
      }

      if (dto.type === StockAdjustmentType.INVENTORY_CORRECTION) {
        const target = Number(dto.targetStock);
        if (
          dto.targetStock === undefined ||
          dto.targetStock === null ||
          !Number.isInteger(target) ||
          target < 0
        ) {
          throw new BadRequestException(
            apiError(ErrorCode.STOCK_INVALID_ADJUSTMENT),
          );
        }
        const delta = target - variant.stock;
        if (delta > 0) {
          await this.receiveUntracedLocked(manager, variant, delta, {
            note: note ?? 'Inventory correction',
            createdById: adminId,
            movementType: StockMovementType.ADJUSTMENT_CORRECTION,
          });
        } else if (delta < 0) {
          await this.outflowLocked(manager, variant, -delta, {
            type: StockMovementType.ADJUSTMENT_CORRECTION,
            note: note ?? 'Inventory correction',
            createdById: adminId,
          });
        }
        return {
          message:
            delta === 0
              ? 'Stock already matches the counted quantity.'
              : 'Inventory correction saved successfully.',
          HttpStatus: HttpStatus.OK,
          data: { stock: variant.stock },
        };
      }

      if (dto.type === StockAdjustmentType.OTHER) {
        const qty = Number(dto.quantity);
        if (
          dto.quantity === undefined ||
          dto.quantity === null ||
          !Number.isInteger(qty) ||
          qty === 0
        ) {
          throw new BadRequestException(
            apiError(ErrorCode.STOCK_INVALID_ADJUSTMENT),
          );
        }
        if (qty > 0) {
          await this.receiveUntracedLocked(manager, variant, qty, {
            note,
            createdById: adminId,
            movementType: StockMovementType.ADJUSTMENT_OTHER,
          });
        } else {
          await this.outflowLocked(manager, variant, -qty, {
            type: StockMovementType.ADJUSTMENT_OTHER,
            note,
            createdById: adminId,
          });
        }
        return {
          message: 'Stock adjustment saved successfully.',
          HttpStatus: HttpStatus.OK,
          data: { stock: variant.stock },
        };
      }

      throw new BadRequestException(
        apiError(ErrorCode.STOCK_INVALID_ADJUSTMENT),
      );
    });
  }

  /* ───────────────────────── order hooks ───────────────────────── */

  /**
   * Returns the carton/lot allocations recorded when order items were consumed.
   * Used by the admin order drawer so staff can see which carton each item came from.
   */
  async getOrderItemAllocations(orderItemIds: string[]) {
    const ids = [...new Set(orderItemIds.filter(Boolean))];
    const byOrderItem = new Map<string, OrderItemAllocationView[]>();
    if (!ids.length) return byOrderItem;

    const allocations = await this._allocationRepo.find({
      where: { orderItemId: In(ids) },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    if (!allocations.length) return byOrderItem;

    const receiptIds = [...new Set(allocations.map((allocation) => allocation.receiptId))];
    const cartonIds = [
      ...new Set(
        allocations
          .map((allocation) => allocation.cartonId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const [receipts, cartons] = await Promise.all([
      this._receiptRepo.find({ where: { id: In(receiptIds) } }),
      cartonIds.length
        ? this._cartonRepo.find({ where: { id: In(cartonIds) } })
        : Promise.resolve([] as StockCarton[]),
    ]);
    const receiptsById = new Map(receipts.map((receipt) => [receipt.id, receipt]));
    const cartonsById = new Map(cartons.map((carton) => [carton.id, carton]));

    // Present allocations in the same FIFO order they were consumed:
    // oldest lot first, then carton position inside that lot.
    const time = (value: Date | string | null | undefined) =>
      value ? new Date(value).getTime() : 0;
    allocations.sort((a, b) => {
      const receiptA = receiptsById.get(a.receiptId);
      const receiptB = receiptsById.get(b.receiptId);
      return (
        time(receiptA?.receivedAt) - time(receiptB?.receivedAt) ||
        time(receiptA?.createdAt) - time(receiptB?.createdAt) ||
        (receiptA?.id ?? '').localeCompare(receiptB?.id ?? '') ||
        (a.cartonId ? (cartonsById.get(a.cartonId)?.position ?? 0) : 0) -
          (b.cartonId ? (cartonsById.get(b.cartonId)?.position ?? 0) : 0) ||
        time(a.createdAt) - time(b.createdAt) ||
        a.id.localeCompare(b.id)
      );
    });

    for (const allocation of allocations) {
      if (!allocation.orderItemId) continue;
      const receipt = receiptsById.get(allocation.receiptId) ?? null;
      const carton = allocation.cartonId
        ? (cartonsById.get(allocation.cartonId) ?? null)
        : null;
      const list = byOrderItem.get(allocation.orderItemId) ?? [];
      list.push({
        id: allocation.id,
        quantity: allocation.quantity,
        cartonCode: carton?.code ?? null,
        cartonPosition: carton?.position ?? null,
        receiptId: allocation.receiptId,
        receiptKind: receipt?.kind ?? null,
        supplierInvoiceNumber: receipt?.supplierInvoiceNumber ?? null,
        invoiceDate: receipt?.invoiceDate ?? null,
        createdAt: allocation.createdAt,
        returnedAt: allocation.returnedAt,
      });
      byOrderItem.set(allocation.orderItemId, list);
    }
    return byOrderItem;
  }

  /**
   * Consumes stock for an order item FIFO and records what was used.
   * Must be called inside the order creation transaction with a locked variant.
   */
  async consumeForOrder(
    manager: EntityManager,
    variant: ProductVariant,
    quantity: number,
    ctx: { orderId: string; orderItemId: string; orderNumber: string },
  ): Promise<void> {
    await this.outflowLocked(manager, variant, quantity, {
      type: StockMovementType.ORDER_OUT,
      orderId: ctx.orderId,
      orderNumber: ctx.orderNumber,
      orderItemId: ctx.orderItemId,
      details: `Order ${ctx.orderNumber}`,
    });
  }

  /**
   * Returns the pieces of a cancelled order item: stock consumed from cartons
   * or invoice lots goes back to those exact cartons/lots, anything without an
   * allocation (orders placed before stock tracking, or ledger drift) is
   * returned as a new untraced lot. Must run inside the cancellation
   * transaction.
   */
  async restoreForOrderItem(
    manager: EntityManager,
    params: {
      orderId: string;
      orderItemId: string;
      variantId: string;
      quantity: number;
      orderNumber: string;
    },
  ): Promise<void> {
    const variant = await this.lockVariant(manager, params.variantId, true);

    const allocations = await manager
      .createQueryBuilder(StockAllocation, 'allocation')
      .setLock('pessimistic_write')
      .where('allocation.order_item_id = :orderItemId', {
        orderItemId: params.orderItemId,
      })
      .andWhere('allocation.returned_at IS NULL')
      .orderBy('allocation.createdAt', 'ASC')
      .getMany();

    let restored = 0;
    const summaries: string[] = [];
    const now = new Date();

    for (const allocation of allocations) {
      const receipt = await manager
        .createQueryBuilder(StockReceipt, 'receipt')
        .setLock('pessimistic_write')
        .where('receipt.id = :id', { id: allocation.receiptId })
        .getOne();
      if (!receipt) continue;

      let qty = 0;
      if (allocation.cartonId) {
        const carton = await manager
          .createQueryBuilder(StockCarton, 'carton')
          .setLock('pessimistic_write')
          .where('carton.id = :id', { id: allocation.cartonId })
          .getOne();
        if (carton) {
          qty = Math.min(
            allocation.quantity,
            Math.max(0, carton.quantityInitial - carton.quantityRemaining),
          );
          if (qty > 0) {
            carton.quantityRemaining += qty;
            await manager.save(StockCarton, carton);
            summaries.push(`${carton.code} ×${qty}`);
          }
        }
      } else {
        qty = Math.min(
          allocation.quantity,
          Math.max(0, receipt.quantityInitial - receipt.quantityRemaining),
        );
        if (qty > 0) {
          const label =
            receipt.kind === StockReceiptKind.TRACED
              ? (receipt.supplierInvoiceNumber ?? 'Invoice')
              : 'Untraced';
          summaries.push(`${label} ×${qty}`);
        }
      }

      if (qty > 0) {
        receipt.quantityRemaining += qty;
        await manager.save(StockReceipt, receipt);
        restored += qty;
      }

      allocation.returnedAt = now;
      await manager.save(StockAllocation, allocation);
    }

    const remainder = params.quantity - restored;
    if (remainder > 0) {
      await this.createUntracedLot(manager, variant.id, remainder, now, {
        note: `Return from cancelled order ${params.orderNumber}`,
      });
      summaries.push(`Untraced ×${remainder}`);
    }

    variant.stock += params.quantity;
    await manager.save(ProductVariant, variant);

    await this.recordMovement(manager, {
      variantId: variant.id,
      type: StockMovementType.ORDER_CANCELLED,
      delta: params.quantity,
      stockAfter: variant.stock,
      orderId: params.orderId,
      orderNumber: params.orderNumber,
      details: `Order ${params.orderNumber} · ${this.summarizeParts(summaries) ?? 'Returned to stock'}`,
    });
  }
}

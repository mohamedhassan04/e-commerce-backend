import { Injectable } from '@nestjs/common';
import { join } from 'path';
import PDFDocument from 'pdfkit';
import { InvoiceData } from './invoice-data';

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 42.52;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

const COLORS = {
  ink: '#1d3124',
  muted: '#617267',
  accent: '#e59560',
  metaBg: '#f3f3e9',
  border: '#dce4dc',
  tableHeadBg: '#e2ece5',
  tableHeadText: '#3c5243',
  rowBorder: '#e5e7dc',
  todoBorder: '#d7a065',
  todoBg: '#fff8ed',
  todoText: '#704b26',
};

type FontName = 'sans' | 'sansBold' | 'serifBold';

interface TextStyle {
  font: FontName;
  size: number;
  color?: string;
  lineGap?: number;
  characterSpacing?: number;
  align?: 'left' | 'center' | 'right';
}

const STYLES = {
  brand: {
    font: 'serifBold',
    size: 11.25,
    color: COLORS.ink,
    characterSpacing: 1.5,
  } as TextStyle,
  invoiceNumber: { font: 'sans', size: 8.25, color: COLORS.muted } as TextStyle,
  title: { font: 'sansBold', size: 18.75, color: COLORS.ink } as TextStyle,
  metaLabel: { font: 'sansBold', size: 7.5, color: COLORS.ink } as TextStyle,
  metaValue: { font: 'sans', size: 7.5, color: COLORS.ink } as TextStyle,
  partyTitle: {
    font: 'sansBold',
    size: 6.75,
    color: COLORS.muted,
    characterSpacing: 0.75,
  } as TextStyle,
  partyName: { font: 'sansBold', size: 9, color: COLORS.ink } as TextStyle,
  partyDetail: {
    font: 'sans',
    size: 7.5,
    color: COLORS.ink,
    lineGap: 4.125,
  } as TextStyle,
  tableHead: {
    font: 'sansBold',
    size: 6,
    color: COLORS.tableHeadText,
    characterSpacing: 0.4,
  } as TextStyle,
  tableCell: { font: 'sans', size: 7.5, color: COLORS.ink } as TextStyle,
  totals: { font: 'sans', size: 7.5, color: COLORS.ink } as TextStyle,
  totalsFinal: { font: 'sansBold', size: 9.75, color: COLORS.ink } as TextStyle,
  todo: {
    font: 'sans',
    size: 7.5,
    color: COLORS.todoText,
    lineGap: 3.4,
  } as TextStyle,
  footer: {
    font: 'sans',
    size: 6,
    color: COLORS.muted,
    lineGap: 3,
  } as TextStyle,
};

@Injectable()
export class InvoicePdfService {
  private readonly fontPaths: Record<FontName, string> = {
    sans: join(__dirname, 'fonts', 'Carlito-Regular.ttf'),
    sansBold: join(__dirname, 'fonts', 'Carlito-Bold.ttf'),
    serifBold: join(__dirname, 'fonts', 'Caladea-Bold.ttf'),
  };

  async createPdf(invoice: InvoiceData): Promise<Buffer> {
    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'A4',
        margin: MARGIN,
        info: { Title: `Faktura ${invoice.number}`, Author: 'Mamolej' },
      });
      const chunks: Buffer[] = [];

      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      try {
        doc.registerFont('sans', this.fontPaths.sans);
        doc.registerFont('sansBold', this.fontPaths.sansBold);
        doc.registerFont('serifBold', this.fontPaths.serifBold);
        this.renderInvoice(doc, invoice);
        doc.end();
      } catch (error) {
        reject(error);
      }
    });
  }

  private renderInvoice(doc: PDFKit.PDFDocument, invoice: InvoiceData): void {
    let y = MARGIN;

    // Header
    const brandBottom = this.drawText(
      doc,
      'MAMOLEJ',
      MARGIN,
      y,
      STYLES.brand,
      260,
    );
    const numberBottom = this.drawText(
      doc,
      invoice.number,
      MARGIN,
      brandBottom + 1.5,
      STYLES.invoiceNumber,
      260,
    );
    const titleBottom = this.drawText(
      doc,
      'Faktura',
      MARGIN,
      y - 1.5,
      { ...STYLES.title, align: 'right' },
      CONTENT_WIDTH,
    );
    const ruleY = Math.max(numberBottom, titleBottom) + 12;
    doc
      .moveTo(MARGIN, ruleY)
      .lineTo(MARGIN + CONTENT_WIDTH, ruleY)
      .lineWidth(2.25)
      .strokeColor(COLORS.accent)
      .stroke();
    y = ruleY + 2.25 + 10.5;

    y = this.renderMeta(doc, invoice, y);
    y = this.renderParties(doc, invoice, y);
    y = this.renderItems(doc, invoice, y);
    y = this.renderTotals(doc, invoice, y);
    y = this.renderTodo(doc, y);
    this.renderFooter(doc, y);
  }

  private renderMeta(
    doc: PDFKit.PDFDocument,
    invoice: InvoiceData,
    y: number,
  ): number {
    const padX = 9.75;
    const padY = 8.25;
    const colGap = 15;
    const rowGap = 3.75;
    const colW = (CONTENT_WIDTH - padX * 2 - colGap) / 2;

    const rows: { left: [string, string]; right: [string, string] }[] = [
      {
        left: ['Datum vystavení:', invoice.issueDate],
        right: ['Datum splatnosti:', invoice.dueDate],
      },
      {
        left: ['Datum uskutečnění plnění:', invoice.supplyDate],
        right: ['Způsob úhrady:', invoice.paymentMethod],
      },
      {
        left: ['Variabilní symbol:', invoice.paymentReference],
        right: ['Daňový režim:', invoice.vatStatus],
      },
    ];

    const layoutCell = (label: string, value: string) => {
      doc.font(STYLES.metaLabel.font).fontSize(STYLES.metaLabel.size);
      const labelW = Math.max(88.5, doc.widthOfString(label)) + 2;
      const valueW = Math.max(10, colW - labelW);
      const height = Math.max(
        this.measure(doc, label, STYLES.metaLabel, labelW),
        this.measure(doc, value, STYLES.metaValue, valueW),
      );
      return { labelW, valueW, height };
    };

    const layouts = rows.map((row) => ({
      left: layoutCell(row.left[0], row.left[1]),
      right: layoutCell(row.right[0], row.right[1]),
    }));
    const contentH =
      layouts.reduce(
        (sum, row) => sum + Math.max(row.left.height, row.right.height),
        0,
      ) +
      rowGap * (rows.length - 1);
    const boxH = contentH + padY * 2;

    doc.save();
    doc.rect(MARGIN, y, CONTENT_WIDTH, boxH).fillColor(COLORS.metaBg).fill();
    doc.restore();

    let rowY = y + padY;
    const leftX = MARGIN + padX;
    const rightX = leftX + colW + colGap;

    rows.forEach((row, index) => {
      const layout = layouts[index];
      const drawCell = (
        cellX: number,
        label: string,
        value: string,
        cellLayout: { labelW: number; valueW: number },
      ) => {
        this.drawText(
          doc,
          label,
          cellX,
          rowY,
          STYLES.metaLabel,
          cellLayout.labelW,
        );
        this.drawText(
          doc,
          value,
          cellX + cellLayout.labelW,
          rowY,
          STYLES.metaValue,
          cellLayout.valueW,
        );
      };

      drawCell(leftX, row.left[0], row.left[1], layout.left);
      drawCell(rightX, row.right[0], row.right[1], layout.right);
      rowY += Math.max(layout.left.height, layout.right.height) + rowGap;
    });

    return y + boxH;
  }

  private renderParties(
    doc: PDFKit.PDFDocument,
    invoice: InvoiceData,
    y: number,
  ): number {
    const pad = 9;
    const gap = 13.5;
    const boxW = (CONTENT_WIDTH - gap) / 2;
    const innerW = boxW - pad * 2;

    const parties = [
      {
        title: 'PRODÁVAJÍCÍ',
        name: invoice.seller.name,
        details: [
          invoice.seller.address,
          `IČO: ${invoice.seller.ico}`,
          `DIČ: ${invoice.seller.dic}`,
          invoice.seller.registry,
          `Bankovní účet: ${invoice.seller.bankAccount}`,
          `${invoice.seller.email} · ${invoice.seller.phone}`,
        ].join('\n'),
      },
      {
        title: 'KUPUJÍCÍ',
        name: invoice.buyer.name,
        details: [
          invoice.buyer.address,
          `E-mail: ${invoice.buyer.email}`,
          `Tel.: ${invoice.buyer.phone}`,
          invoice.buyer.businessIds,
        ].join('\n'),
      },
    ];

    const layouts = parties.map((party) => {
      const titleH = this.measure(doc, party.title, STYLES.partyTitle, innerW);
      const nameH = this.measure(doc, party.name, STYLES.partyName, innerW);
      const detailsH = this.measure(
        doc,
        party.details,
        STYLES.partyDetail,
        innerW,
      );
      return {
        titleH,
        nameH,
        detailsH,
        contentH: titleH + 6 + nameH + 1.5 + detailsH,
      };
    });
    const boxH = Math.max(
      75,
      Math.max(...layouts.map((layout) => layout.contentH)) + pad * 2,
    );
    const boxY = y + 13.5;

    parties.forEach((party, index) => {
      const boxX = MARGIN + index * (boxW + gap);
      doc.save();
      doc
        .roundedRect(boxX, boxY, boxW, boxH, 4.5)
        .lineWidth(0.75)
        .strokeColor(COLORS.border)
        .stroke();
      doc.restore();

      const textX = boxX + pad;
      let textY = boxY + pad;
      textY = this.drawText(
        doc,
        party.title,
        textX,
        textY,
        STYLES.partyTitle,
        innerW,
      );
      textY += 6;
      textY = this.drawText(
        doc,
        party.name,
        textX,
        textY,
        STYLES.partyName,
        innerW,
      );
      textY += 1.5;
      this.drawText(
        doc,
        party.details,
        textX,
        textY,
        STYLES.partyDetail,
        innerW,
      );
    });

    return boxY + boxH;
  }

  private renderItems(
    doc: PDFKit.PDFDocument,
    invoice: InvoiceData,
    y: number,
  ): number {
    const headerStyle = STYLES.tableHead;
    const cellStyle = STYLES.tableCell;
    const columns: { width: number; align: 'left' | 'center' | 'right' }[] = [
      { width: 70, align: 'left' },
      { width: CONTENT_WIDTH - (70 + 40 + 62 + 62 + 58), align: 'left' },
      { width: 40, align: 'center' },
      { width: 62, align: 'right' },
      { width: 62, align: 'right' },
      { width: 58, align: 'right' },
    ];
    const headers = ['KÓD', 'POPIS', 'POČET', 'CENA ZA KUS', 'CELKEM', 'DPH'];
    const padX = 4.5;
    const padY = 6;

    const drawHeader = (headerY: number): number => {
      const height =
        Math.max(
          ...headers.map((header, index) =>
            this.measure(
              doc,
              header,
              headerStyle,
              columns[index].width - padX * 2,
            ),
          ),
        ) +
        padY * 2;

      doc.save();
      doc
        .rect(MARGIN, headerY, CONTENT_WIDTH, height)
        .fillColor(COLORS.tableHeadBg)
        .fill();
      doc.restore();

      let colX = MARGIN;
      headers.forEach((header, index) => {
        this.drawText(
          doc,
          header,
          colX + padX,
          headerY + padY,
          { ...headerStyle, align: columns[index].align },
          columns[index].width - padX * 2,
        );
        colX += columns[index].width;
      });

      return height;
    };

    y += 14.25;
    y += drawHeader(y);

    const maxBottom = PAGE_HEIGHT - MARGIN;
    for (const item of invoice.items ?? []) {
      const cells = [
        item.code ?? '',
        item.description ?? '',
        String(item.quantity ?? ''),
        item.unitPrice ?? '',
        item.lineTotal ?? '',
        item.vat ?? '',
      ];
      const rowH =
        Math.max(
          ...cells.map((cell, index) =>
            this.measure(doc, cell, cellStyle, columns[index].width - padX * 2),
          ),
        ) +
        padY * 2;

      if (y + rowH > maxBottom) {
        doc.addPage();
        y = MARGIN;
        y += drawHeader(y);
      }

      let colX = MARGIN;
      cells.forEach((cell, index) => {
        this.drawText(
          doc,
          cell,
          colX + padX,
          y + padY,
          { ...cellStyle, align: columns[index].align },
          columns[index].width - padX * 2,
        );
        colX += columns[index].width;
      });

      doc
        .moveTo(MARGIN, y + rowH)
        .lineTo(MARGIN + CONTENT_WIDTH, y + rowH)
        .lineWidth(0.75)
        .strokeColor(COLORS.rowBorder)
        .stroke();
      y += rowH;
    }

    return y;
  }

  private renderTotals(
    doc: PDFKit.PDFDocument,
    invoice: InvoiceData,
    y: number,
  ): number {
    const totalsW = CONTENT_WIDTH * 0.48;
    const totalsX = MARGIN + CONTENT_WIDTH - totalsW;
    const pad = 4.5;
    const valueW = 126;
    const labelW = totalsW - valueW;

    const regularRows: [string, string][] = [
      ['Součet zboží dle objednávky:', invoice.itemsTotal],
      ['Doprava:', invoice.shipping],
    ];

    const regularH = regularRows.map(
      ([label, value]) =>
        Math.max(
          this.measure(doc, label, STYLES.totals, labelW - pad),
          this.measure(
            doc,
            value,
            { ...STYLES.totals, align: 'right' },
            valueW - pad,
          ),
        ) +
        pad * 2,
    );
    const finalH =
      Math.max(
        this.measure(doc, 'Celkem k úhradě:', STYLES.totalsFinal, labelW - pad),
        this.measure(
          doc,
          invoice.totalDue,
          { ...STYLES.totalsFinal, align: 'right' },
          valueW - pad,
        ),
      ) +
      7.5 +
      4.5;
    const blockH = regularH.reduce((sum, h) => sum + h, 0) + finalH;

    y += 9.75;
    if (y + blockH > PAGE_HEIGHT - MARGIN - 24) {
      doc.addPage();
      y = MARGIN + 9.75;
    }

    const labelX = totalsX + pad;
    const valueX = totalsX + labelW;

    regularRows.forEach(([label, value], index) => {
      this.drawText(doc, label, labelX, y + pad, STYLES.totals, labelW - pad);
      this.drawText(
        doc,
        value,
        valueX,
        y + pad,
        { ...STYLES.totals, align: 'right' },
        valueW - pad,
      );
      y += regularH[index];
    });

    doc
      .moveTo(totalsX, y)
      .lineTo(totalsX + totalsW, y)
      .lineWidth(1.5)
      .strokeColor(COLORS.ink)
      .stroke();

    const finalStyle = { ...STYLES.totalsFinal };
    this.drawText(
      doc,
      'Celkem k úhradě:',
      labelX,
      y + 7.5,
      finalStyle,
      labelW - pad,
    );
    this.drawText(
      doc,
      invoice.totalDue,
      valueX,
      y + 7.5,
      { ...finalStyle, align: 'right' },
      valueW - pad,
    );
    y += finalH;

    return y;
  }

  private renderTodo(doc: PDFKit.PDFDocument, y: number): number {
    const text =
      'Některé účetní a daňové údaje jsou označeny [TODO], protože nejsou u objednávky uloženy. Doplňte je a ověřte před použitím této faktury jako daňového dokladu.';
    const padX = 9;
    const padY = 7.5;
    const textW = CONTENT_WIDTH - padX * 2;
    const textH = this.measure(doc, text, STYLES.todo, textW);
    const boxH = textH + padY * 2;

    y += 12.75;
    if (y + boxH > PAGE_HEIGHT - MARGIN) {
      doc.addPage();
      y = MARGIN;
    }

    doc.save();
    doc
      .roundedRect(MARGIN, y, CONTENT_WIDTH, boxH, 3.75)
      .fillColor(COLORS.todoBg)
      .fill();
    doc.restore();
    doc
      .roundedRect(MARGIN, y, CONTENT_WIDTH, boxH, 3.75)
      .lineWidth(0.75)
      .strokeColor(COLORS.todoBorder)
      .stroke();

    this.drawText(doc, text, MARGIN + padX, y + padY, STYLES.todo, textW);
    return y + boxH;
  }

  private renderFooter(doc: PDFKit.PDFDocument, y: number): void {
    const text =
      'Tento doklad byl vytvořen automaticky při přijetí objednávky. Částka za zboží odpovídá údajům uloženým u objednávky.';
    const textH = this.measure(doc, text, STYLES.footer, CONTENT_WIDTH);

    y += 15;
    if (y + 6 + textH > PAGE_HEIGHT - MARGIN) {
      doc.addPage();
      y = MARGIN;
    }

    doc
      .moveTo(MARGIN, y)
      .lineTo(MARGIN + CONTENT_WIDTH, y)
      .lineWidth(0.75)
      .strokeColor(COLORS.border)
      .stroke();

    this.drawText(doc, text, MARGIN, y + 6, STYLES.footer, CONTENT_WIDTH);
  }

  private measure(
    doc: PDFKit.PDFDocument,
    text: string,
    style: TextStyle,
    width: number,
  ): number {
    doc.font(style.font).fontSize(style.size);
    return doc.heightOfString(text ?? '', {
      width,
      lineGap: style.lineGap ?? 0,
      characterSpacing: style.characterSpacing ?? 0,
      align: style.align ?? 'left',
    });
  }

  private drawText(
    doc: PDFKit.PDFDocument,
    text: string,
    x: number,
    y: number,
    style: TextStyle,
    width: number,
  ): number {
    doc
      .font(style.font)
      .fontSize(style.size)
      .fillColor(style.color ?? COLORS.ink);
    doc.text(text ?? '', x, y, {
      width,
      lineGap: style.lineGap ?? 0,
      characterSpacing: style.characterSpacing ?? 0,
      align: style.align ?? 'left',
    });
    return doc.y;
  }
}

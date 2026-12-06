import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import Handlebars from 'handlebars';
import chromium from '@sparticuz/chromium';
import puppeteer, { Browser } from 'puppeteer-core';
import { InvoiceData } from './invoice-data';

@Injectable()
export class InvoicePdfService implements OnModuleDestroy {
  private readonly renderTemplate = Handlebars.compile(
    readFileSync(join(__dirname, 'templates', 'invoice.hbs'), 'utf8'),
  );
  private browserPromise: Promise<Browser> | null = null;

  async createPdf(invoice: InvoiceData): Promise<Buffer> {
    const browser = await this.getBrowser();
    const page = await browser.newPage();

    try {
      await page.setContent(this.renderTemplate(invoice), { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      const pdf = await page.pdf({
        format: 'A4',
        printBackground: true,
        preferCSSPageSize: true,
      });
      return Buffer.from(pdf);
    } finally {
      await page.close();
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.browserPromise) {
      const browser = await this.browserPromise.catch(() => null);
      await browser?.close();
      this.browserPromise = null;
    }
  }

  private async getBrowser(): Promise<Browser> {
    if (!this.browserPromise) {
      this.browserPromise = this.launchBrowser();
    }

    try {
      return await this.browserPromise;
    } catch (error) {
      this.browserPromise = null;
      throw error;
    }
  }

  private async launchBrowser(): Promise<Browser> {
    if (process.platform === 'linux') {
      const executablePath = await chromium.executablePath();
      return puppeteer.launch({
        args: chromium.args,
        executablePath,
        headless: true,
      });
    }

    const executablePath = this.findLocalBrowser();
    if (!executablePath) {
      throw new Error(
        'No local Chromium-based browser found. Set PUPPETEER_EXECUTABLE_PATH to Chrome or Edge.',
      );
    }

    return puppeteer.launch({ executablePath, headless: true });
  }

  private findLocalBrowser(): string | undefined {
    const candidates = [
      process.env.PUPPETEER_EXECUTABLE_PATH,
      process.platform === 'win32' && process.env.PROGRAMFILES
        ? join(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe')
        : undefined,
      process.platform === 'win32' && process.env['PROGRAMFILES(X86)']
        ? join(process.env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe')
        : undefined,
      process.platform === 'win32' && process.env.LOCALAPPDATA
        ? join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe')
        : undefined,
      process.platform === 'win32' && process.env.PROGRAMFILES
        ? join(process.env.PROGRAMFILES, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
        : undefined,
      process.platform === 'win32' && process.env['PROGRAMFILES(X86)']
        ? join(process.env['PROGRAMFILES(X86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe')
        : undefined,
      process.platform === 'darwin'
        ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
        : undefined,
      process.platform === 'darwin'
        ? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
        : undefined,
    ];

    return candidates.find((candidate) => candidate && existsSync(candidate));
  }
}

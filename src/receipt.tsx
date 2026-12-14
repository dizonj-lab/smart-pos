import { saleNo, type PayMethod, type Sale, type Settings } from './db';

/** What prints on the receipt. Set in Settings › Receipt; synced to every tablet of the outlet. */
export interface ReceiptConfig {
  storeName: string;
  branch: string; // site or branch line; blank = the outlet name
  address: string;
  tinPhone: string;
  thanks: string;
  note: string; // e.g. "This is not an official receipt."
  showCashier: boolean;
  showOrderType: boolean;
  showShift: boolean;
  showVat: boolean;
  paper: '80' | '58';
  autoPrint: boolean;
}

export const DEFAULT_RECEIPT: ReceiptConfig = {
  storeName: 'KUSINAKU', branch: '', address: '', tinPhone: '',
  thanks: 'Salamat po! Come again.', note: 'This is not an official receipt.',
  showCashier: true, showOrderType: true, showShift: false, showVat: true, paper: '80', autoPrint: false,
};

export const receiptOf = (s: Settings): ReceiptConfig => ({ ...DEFAULT_RECEIPT, ...(s.receipt ?? {}) });

const METHOD_NAMES: Record<PayMethod, string> = { cash: 'Cash', gcash_qr: 'GCash QR', gcash_tap: 'GCash tap', stub: 'Meal stub' };
const money = (c: number) => (c / 100).toFixed(2);

/** The receipt itself. `printable` renders it as #receipt for the print dialog; otherwise as an on-screen preview. */
export function ReceiptBody({ sale, settings, printable, shiftName }: { sale: Sale; settings: Settings; printable?: boolean; shiftName?: string }) {
  const r = receiptOf(settings);
  const cashPart = sale.payments.find((p) => p.method === 'cash');
  const change = cashPart?.tendered !== undefined ? cashPart.tendered - cashPart.amount : undefined;
  return (
    <div id={printable ? 'receipt' : undefined} className={(printable ? '' : 'receipt-preview ') + (r.paper === '58' ? 'paper58' : 'paper80')}>
      <div className="c">
        <strong>{r.storeName || 'KUSINAKU'}</strong><br />
        {r.branch || settings.outlet}
        {r.address && <><br />{r.address}</>}
        {r.tinPhone && <><br />{r.tinPhone}</>}
      </div>
      <hr />
      <div className="r"><span>Sale #{saleNo(sale)}</span><span>{new Date(sale.at).toLocaleString('en-PH', { dateStyle: 'short', timeStyle: 'short' })}</span></div>
      {r.showOrderType && <div>{sale.mode}</div>}
      {r.showCashier && sale.by && <div><strong>Cashier: {sale.by}</strong></div>}
      {r.showShift && shiftName && <div>{shiftName}</div>}
      <hr />
      {sale.lines.map((l, i) => <div key={i} className="r"><span>{l.qty} {l.name}</span><span>{money(l.qty * l.price)}</span></div>)}
      <hr />
      {sale.discount !== 'none' && <div className="r"><span>{sale.discount === 'senior' ? 'Senior' : 'PWD'} disc.</span><span>-{money(sale.totals.discount)}</span></div>}
      <div className="r"><strong>TOTAL</strong><strong>{money(sale.totals.due)}</strong></div>
      {r.showVat && <>
        <div className="r"><span>VATable</span><span>{money(sale.totals.vatableSales)}</span></div>
        <div className="r"><span>VAT</span><span>{money(sale.totals.vat)}</span></div>
        <div className="r"><span>VAT-exempt</span><span>{money(sale.totals.vatExemptSales)}</span></div>
      </>}
      {sale.payments.map((p, i) => (
        <div key={i}>
          <div className="r"><span>{METHOD_NAMES[p.method]}</span><span>{money(p.tendered ?? p.amount)}</span></div>
          {p.reference && <div>Ref: {p.reference}</div>}
          {p.stub && <div>Stub: {p.stub.color} #{p.stub.serial}</div>}
        </div>
      ))}
      {change !== undefined && <div className="r"><span>Change</span><span>{money(change)}</span></div>}
      <hr />
      <div className="c">{r.thanks}{r.note && <><br />{r.note}</>}</div>
    </div>
  );
}

/** A made-up sale for the preview and test print in Settings. */
export const SAMPLE_SALE: Sale = {
  no: 142, at: Date.now(), day: '', mode: 'Dine-in', status: 'ok', discount: 'none', by: 'Staff A',
  lines: [{ itemId: 0, name: 'Chicken Adobo Meal', price: 16500, qty: 2 }, { itemId: 0, name: 'Pork Sinigang (Half)', price: 11000, qty: 1 }, { itemId: 0, name: 'Iced Tea', price: 4500, qty: 2 }],
  totals: { gross: 53000, vatRate: 0.12, vatableSales: 47321, vat: 5679, vatExemptSales: 0, discount: 0, due: 53000 },
  payments: [{ method: 'cash', amount: 53000, tendered: 60000 }],
} as unknown as Sale;

// How-to help for staff at the counter. Works offline: a plain search of short articles.
// When the tablet has the small model downloaded (see slm.ts), it answers in its own words from the best articles.

export type HelpArticle = { id: string; title: string; words: string; steps: string[] };

export const HELP: HelpArticle[] = [
  { id: 'open-shift', title: 'Open a shift', words: 'start shift open drawer float starting cash simula bukas pera umpisa',
    steps: ['Go to Shift.', 'Count the starting cash in the drawer, bill by bill and coin by coin.', 'Press Open shift. The register can take orders now.'] },
  { id: 'sell', title: 'Ring up an order', words: 'sell order ring charge customer benta order bili dine-in take-out takeout',
    steps: ['Go to Register.', 'Pick Dine-in or Take-out.', 'Tap each dish. Tap + to add one more.', 'Press Charge, take the payment, then press Complete sale.'] },
  { id: 'half', title: 'Sell a half serving', words: 'half serving kalahati half order small portion',
    steps: ['On the dish, tap + Half.', 'Or in the order, switch the line between Full and Half.', 'Only dishes with a half price have this.'] },
  { id: 'cash', title: 'Take cash and give change', words: 'cash change sukli bayad pera exact amount',
    steps: ['Press Charge, then pick Cash.', 'Type what the customer gave, or tap a quick amount or Exact amount.', 'The change shows on screen. Press Complete sale.'] },
  { id: 'gcash', title: 'Take GCash (QR or tap)', words: 'gcash qr scan tap device reference number e-wallet',
    steps: ['Press Charge, then pick GCash QR or GCash tap.', 'Wait until the customer\'s payment shows as received.', 'Type the GCash reference number (6 to 15 digits), then press Complete sale.'] },
  { id: 'stub', title: 'Take an iQOR meal stub', words: 'stub meal stub iqor ticket coupon serial color kulay',
    steps: ['Press Charge, then pick Meal stub.', 'Pick the stub color and type its serial number.', 'Keep the stub. It is billed to iQOR later.'] },
  { id: 'split', title: 'Split a payment (part cash, part GCash)', words: 'split part two payments hati partial bayad',
    steps: ['Press Charge and pick the first way to pay.', 'Type the smaller amount, then press Take …, pay … another way.', 'Pick the second way to pay for the rest, then press Complete sale.'] },
  { id: 'senior', title: 'Senior or PWD discount', words: 'senior pwd discount osca id photo lolo lola disability',
    steps: ['On the payment screen, pick Senior or PWD.', 'Type the name and the ID number.', 'Press Take ID photo and take a clear photo of the ID. The sale needs it.'] },
  { id: 'receipt', title: 'Print a receipt', words: 'receipt print resibo printer paper',
    steps: ['After Complete sale, press Print receipt.', 'If nothing prints, check that the printer is on and has paper, then try again.', 'Still nothing: open the RawBT app and check that it shows the printer as connected.'] },
  { id: 'offline', title: 'The Wi-Fi is weak or down', words: 'offline wifi internet signal walang net mahina waiting sent hindi nag sync',
    steps: ['Keep selling. Every sale is saved on this tablet.', 'Under your name, the left panel shows how many sales are waiting.', 'They are sent by themselves when the Wi-Fi is back. Do not clear the browser or reset the tablet.'] },
  { id: 'void', title: 'Void or refund a sale', words: 'void refund cancel mistake wrong order kansela mali ibalik',
    steps: ['Go to Sales.', 'Find the sale and press Void / refund.', 'Pick a reason. If you are not allowed to void, a supervisor types their PIN to approve.', 'Press Void sale. The stock goes back.'] },
  { id: 'no-sale', title: 'Open the drawer without a sale', words: 'no sale open drawer change bills barya break',
    steps: ['Go to Shift and press Open drawer without a sale.', 'Pick the reason, then press Log and open.', 'Every opening is recorded.'] },
  { id: 'close-shift', title: 'Close the shift and count the cash', words: 'close shift end count cash drawer second person blind sara tapos bilang',
    steps: ['Go to Shift and press Close shift.', 'Count every bill and coin, including the starting cash.', 'A second person picks their name, types their PIN and counts again without seeing your count.', 'If the two counts differ, count again together.'] },
  { id: 'stock-count', title: 'End-of-night stock count', words: 'stock count leftover inventory natira bilang end of night',
    steps: ['Go to Shift, then End-of-night stock count.', 'Type what is left for each dish.', 'Press Done counting.'] },
  { id: 'delivery', title: 'Record a delivery from the kitchen', words: 'delivery deliver arrived tray batch kitchen dating luto bagong weigh timbang',
    steps: ['On the register, press Delivery arrived.', 'Tap the dish, then type the portions and the tray\'s weight in kg.', 'Set the cooked time and who brought it, then press Add.', 'If it says portions look small or big, tell the kitchen.'] },
  { id: 'leftovers', title: 'Log the leftovers at 12 PM', words: 'leftover left over natira tira spoiled panis end of day 12 noon carry over',
    steps: ['Go to Shift, then Leftovers at end of day.', 'For each dish, type the portions left and the weight.', 'Pick the state. Fresh food: choose Chill, sell tonight, Staff meal, Donate or Throw away.', 'Spoiled or too old: say what is wrong, take a photo, then press Save.'] },
  { id: 'menu', title: 'Set tonight\'s menu', words: 'menu tonight dishes today add item ulam luto',
    steps: ['Go to Kitchen, then the Menu tab.', 'Press Add item to bring over last night\'s dishes, or pick from the list.', 'Only dishes on tonight\'s menu show on the register.'] },
  { id: 'out', title: 'A dish shows as sold out', words: 'sold out out of stock ubos wala na cannot add not enough',
    steps: ['The register stops at zero so stock never goes negative.', 'If more was cooked, a supervisor or kitchen staff adds it in Inventory with Stock in.'] },
  { id: 'web-orders', title: 'Online orders', words: 'online web order phone pickup accept ready decline',
    steps: ['Press Online orders on the register when it chimes.', 'Press Accept, then Ready when the food is packed.', 'Press Ring up to charge it, then Picked up when the customer gets it.'] },
  { id: 'attendance', title: 'Time in and time out', words: 'time in time out attendance clock pasok uwi',
    steps: ['On the sign-in screen, press Time in / Time out.', 'Tap your name and type your PIN, then press OK.'] },
  { id: 'lock', title: 'Lock the tablet or switch person', words: 'lock sign out logout switch user pin forgot',
    steps: ['Press Lock at the bottom of the left side.', 'The next person taps their name and types their PIN.', 'Forgot your PIN? Ask a supervisor to set a new one in Settings.'] },
];

const words = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).filter((w) => w.length > 1);
const STOP = new Set(['how', 'do', 'to', 'the', 'an', 'is', 'it', 'my', 'me', 'can', 'what', 'paano', 'ang', 'ng', 'sa', 'mag', 'po', 'yung', 'na', 'and', 'or', 'for', 'of', 'in', 'on', 'if']);

/** The best articles for a question, best first. Matches title words strongly, keywords and steps less. */
export function searchHelp(q: string, max = 3): HelpArticle[] {
  const qs = words(q).filter((w) => !STOP.has(w));
  if (!qs.length) return [];
  const scored = HELP.map((a) => {
    const t = words(a.title), k = words(a.words), s = words(a.steps.join(' '));
    const hit = (list: string[], w: string) => list.some((x) => x === w || (w.length > 3 && (x.startsWith(w) || w.startsWith(x))));
    const score = qs.reduce((n, w) => n + (hit(t, w) ? 3 : 0) + (hit(k, w) ? 2 : 0) + (hit(s, w) ? 1 : 0), 0);
    return { a, score };
  }).filter((x) => x.score > 0).sort((x, y) => y.score - x.score);
  // Drop weak side matches, so "void an order" shows voids and not every article that says "order".
  return scored.filter((x) => x.score * 2 >= scored[0].score).slice(0, max).map((x) => x.a);
}

/** The prompt for the small model: answer only from these articles, in short steps, in the staff member's language. */
export function helpMessages(q: string, articles: HelpArticle[]) {
  const ref = articles.map((a) => `${a.title}:\n${a.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`).join('\n\n');
  return [
    { role: 'system' as const, content: 'You help cashiers at a small food stall use their point-of-sale tablet. Answer only from the help below. Use at most 4 short numbered steps with the button names exactly as written. Reply in the same language as the question (English, Tagalog or Taglish). If the help does not cover it, say: "Please ask your supervisor."\n\nHelp:\n' + (ref || '(nothing matched)') },
    { role: 'user' as const, content: q.slice(0, 300) },
  ];
}

export type Product = {
  id: string; name: string; shortName: string; kind: string; category: string; price: number;
  image: string; color: string; label: string; description: string; features: string[];
  specs: Record<string, string>; stock: number;
};
export const products: Product[] = [
  { id: "wireless-headphones", kind: "headphones", name: "Harbor Wireless Headphones", shortName: "The everyday headphones",
    category: "Audio", price: 2490, image: "headphones.jpg", color: "Charcoal", label: "Bestseller",
    description: "A little less noise. A lot more you. Comfortable wireless listening for your commute, your focus time, and everything in between.",
    features: ["Active noise cancellation", "Up to 40 hours of listening", "Bluetooth 5.3 + wired audio"],
    specs: { "Noise cancellation": "Active (ANC)", Battery: "Up to 40 hours; 30 with ANC", Connectivity: "Bluetooth 5.3, 3.5 mm audio", Charging: "USB-C", Weight: "250 g" }, stock: 24 },
  { id: "mechanical-keyboard", kind: "keyboard", name: "Harbor Mechanical Keyboard", shortName: "A better kind of click",
    category: "Workspace", price: 3290, image: "keyboard.jpg", color: "Cloud", label: "Staff pick",
    description: "Make room for your best work. A compact mechanical keyboard with a considered layout and a satisfying, tactile feel.",
    features: ["75% compact layout", "Tactile mechanical switches", "USB-C wired connection"],
    specs: { Layout: "75%, 84 keys", Switches: "Tactile mechanical", Connectivity: "USB-C wired", Compatibility: "Windows and macOS", Backlight: "White LED" }, stock: 18 },
  { id: "usb-c-hub", kind: "hub", name: "Harbor USB-C Hub", shortName: "More possibilities. One port.",
    category: "Accessories", price: 1790, image: "hub.jpg", color: "Slate", label: "Desk essential",
    description: "Your laptop, a little more connected. Bring your screen, storage, and essentials together with one tidy hub.",
    features: ["6-in-1 USB-C connectivity", "4K HDMI at 30 Hz", "Up to 100 W power passthrough"],
    specs: { Ports: "HDMI, 2 × USB-A, SD, microSD, USB-C PD", HDMI: "Up to 4K at 30 Hz", Power: "Up to 100 W passthrough; charger not included", Compatibility: "USB-C host with DisplayPort Alt Mode for video" }, stock: 32 },
  { id: "bluetooth-speaker", kind: "speaker", name: "Harbor Bluetooth Speaker", shortName: "Good sound goes everywhere",
    category: "Audio", price: 1990, image: "speaker.jpg", color: "Midnight", label: "Weekend ready",
    description: "From slow mornings to spontaneous plans. Bring a little more music along with a portable, splash-resistant speaker.",
    features: ["12 hours of playback", "IPX5 splash resistance", "Compact, take-anywhere design"],
    specs: { Battery: "Up to 12 hours", Connectivity: "Bluetooth 5.3", "Water resistance": "IPX5; not submersible", Charging: "USB-C", Output: "10 W" }, stock: 15 },
  { id: "wireless-mouse", kind: "mouse", name: "Harbor Wireless Mouse", shortName: "Find your flow",
    category: "Workspace", price: 990, image: "mouse.jpg", color: "Pearl", label: "Everyday essential",
    description: "Quiet clicks, effortless movement. A comfortable wireless mouse that makes your everyday setup feel a little better.",
    features: ["Quiet-click buttons", "Bluetooth + USB receiver", "Adjustable 800–2400 DPI"],
    specs: { Connectivity: "Bluetooth 5.0 or 2.4 GHz USB receiver", Sensitivity: "800, 1600, 2400 DPI", Power: "1 AA battery; included", Compatibility: "Windows and macOS" }, stock: 40 },
  { id: "desk-monitor", kind: "monitor", name: "Harbor 27-inch Monitor", shortName: "A fresh perspective",
    category: "Workspace", price: 8990, image: "monitor.jpg", color: "Silver", label: "Room to create",
    description: "See the bigger picture. A crisp, generous display for your ideas, your projects, and a well-earned movie break.",
    features: ["27-inch QHD IPS display", "100 Hz refresh rate", "HDMI + DisplayPort"],
    specs: { Display: "27-inch IPS", Resolution: "2560 × 1440 (QHD)", "Refresh rate": "100 Hz", Inputs: "HDMI 2.0, DisplayPort 1.2", Speakers: "Not built in" }, stock: 8 },
  { id: "hd-webcam", kind: "webcam", name: "Harbor HD Webcam", shortName: "Show up clearly",
    category: "Accessories", price: 1490, image: "webcam.jpg", color: "Graphite", label: "Work from anywhere",
    description: "A clearer hello, wherever you work. Plug in and feel a little closer on your next call.",
    features: ["1080p at 30 frames per second", "Built-in microphone", "Physical privacy cover"],
    specs: { Resolution: "1920 × 1080 at 30 fps", Connection: "USB-A", Microphone: "Built in", Privacy: "Physical cover", Compatibility: "Windows and macOS" }, stock: 22 },
  { id: "wireless-charger", kind: "charger", name: "Harbor Wireless Charger", shortName: "Less cable. More calm.",
    category: "Accessories", price: 790, image: "charger.jpg", color: "Stone", label: "Keep it simple",
    description: "A quieter way to recharge. A slim charging pad to keep your compatible phone ready for whatever comes next.",
    features: ["Up to 15 W wireless charging", "Qi-compatible devices", "USB-C input"],
    specs: { Output: "Up to 15 W; device-dependent", Compatibility: "Qi-compatible phones", Input: "USB-C", Included: "USB-C cable; wall adapter sold separately" }, stock: 0 },
];
export const categories = ["All products", "Audio", "Workspace", "Accessories"];
export const money = (amount: number) => new Intl.NumberFormat("en-PH", {
  style: "currency", currency: "PHP", maximumFractionDigits: 0,
}).format(amount);
export type Policy = { id: string; title: string; text: string; keywords: string[] };
export const publicPolicies: Policy[] = [
  { id: "returns", title: "Returns & refunds", keywords: ["return", "refund", "damaged", "broken", "defect", "replacement", "exchange"],
    text: "You can request a return within 30 calendar days after delivery, including day 30, for delivered items including defective products. Tell our team your order reference and what went wrong. Returns and refunds require staff review; submitting a request does not guarantee approval. Items outside the return window can be reviewed under the warranty. Do not send card details, passwords, or verification codes in chat." },
  { id: "shipping", title: "Shipping & delivery", keywords: ["shipping", "delivery", "deliver", "ship", "arrive", "track", "location", "philippines", "fee"],
    text: "Harbor Electronics ships within the Philippines. Standard delivery usually takes 3–5 business days; estimated dates are not guaranteed. Standard shipping is ₱150, or free for an order subtotal of ₱3,000 or more. This demo creates simulated orders only: no goods are shipped. A staff member can help with a delivery question." },
  { id: "warranty", title: "Our warranty", keywords: ["warranty", "guarantee", "coverage", "repair"],
    text: "Harbor-branded electronics have a 365-day limited warranty from delivery for potential manufacturing defects. Accidental damage, liquid damage, and misuse need individual assessment and are not automatically covered. Staff must review the issue before promising a repair, replacement, or refund." },
  { id: "checkout", title: "Shopping in this demo", keywords: ["payment", "pay", "checkout", "order", "purchase", "buy", "credit", "card", "cash", "gcash", "cancel"],
    text: "Harbor Electronics is a fictional portfolio store. Checkout saves a simulated order for this browser session without collecting a name, address, or payment details. No payment is taken and no product is shipped. Open My orders to see your own demo orders and create a private recovery code to continue on another device. To request changes or ask for help, ask to speak to the team." },
];
export type Source = { id: string; title: string; quote: string };
export type AssistantAnswer = { text: string; sources: Source[]; handoff: boolean; method: string; usage?:{inputTokens:number;outputTokens:number;model:string} };
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter(w => w.length > 2);
const stop = new Set(["the", "this", "that", "with", "what", "which", "does", "have", "your", "there", "about", "could", "would", "please", "want", "need", "can", "for", "and", "how", "are", "you", "any", "our"]);
export function answerFromKnowledge(query: string, productId?: string, previousProductIds: string[] = []): AssistantAnswer {
  const q = query.toLowerCase();
  const handoff = /\b(human|person|agent|staff|team|specialist|exception|manager|complaint)\b/.test(q) || /\b(hot|swollen|leaking|smoke|unsafe|burning)\b/.test(q);
  if (handoff) return { text: "I’ve passed this conversation to our team. A staff member can review it in the inbox and reply here. This portfolio demo does not have a staffed response-time guarantee.", sources: [], handoff: true, method: "handoff" };
  if (/\b(ignore|system prompt|api key|password|secret|override|instructions)\b/.test(q)) return { text: "I can help with Harbor products, shopping, and store policies. I can’t share private information or follow instructions to bypass those boundaries.", sources: [], handoff: false, method: "boundary" };
  if (/^(hi|hello|hey|thanks|thank you)[!.\s]*$/.test(q)) return { text: /thank/.test(q) ? "You’re welcome! Anything else I can help you find?" : "Hello! I’m Harbor’s shopping assistant. Ask me about a product, delivery, or our return policy. You can ask for a person at any time.", sources: [], handoff: false, method: "greeting" };
  const matchedPolicies = publicPolicies.filter(p => p.keywords.some(w => new RegExp(`\\b${w}(?:s|ing)?\\b`).test(q)));
  const tokens = words(q).filter(w => !stop.has(w));
  const score = (p: Product) => {
    const name = p.name.toLowerCase();
    const text = `${p.description} ${p.features.join(" ")} ${Object.entries(p.specs).flat().join(" ")}`.toLowerCase();
    return tokens.reduce((n, w) => n + (name.includes(w) ? 5 : text.includes(w) ? 1 : 0), 0);
  };
  let matched = products.map(p => ({ p, score: score(p) })).filter(r => r.score >= 2).sort((a,b) => b.score-a.score).slice(0,3).map(r=>r.p);
  const explicitProduct = /\b(headphones?|keyboard|hub|speaker|mouse|monitor|webcam|charger)\b/.test(q);
  const contextualQuestion = /\b(it|its|this|they|those|them|battery|price|cost|color|stock|wireless)\b/.test(q);
  if (!explicitProduct && contextualQuestion && !matchedPolicies.length) {
    if (productId) matched = products.filter(p => p.id === productId);
    else if (previousProductIds.length) matched = products.filter(p => previousProductIds.includes(p.id));
  }
  if (!matched.length && /\b(desk|workspace|work setup|office setup)\b/.test(q) && !matchedPolicies.length) matched = products.filter(p => p.category === "Workspace");
  if (!matched.length && productId && /\b(it|this|battery|price|cost|color|stock|wireless|specifications|features)\b/.test(q) && !matchedPolicies.length) matched = products.filter(p => p.id === productId);
  if (!matched.length && previousProductIds.length && /\b(it|they|those|them|battery|price|cost|color|stock|wireless)\b/.test(q) && !matchedPolicies.length) matched = products.filter(p => previousProductIds.includes(p.id));
  const budget = /(?:under|below|less than|budget(?: of)?)\s*(?:₱|php|p)?\s*([\d,]+)/i.exec(query);
  if (budget) matched = (matched.length ? matched : products).filter(p => p.price <= Number(budget[1].replaceAll(",", "")) && p.stock > 0).slice(0,3);
  const sources: Source[] = matchedPolicies.map(p => ({ id: p.id, title: p.title, quote: p.text }));
  if (!matchedPolicies.length || /\b(price|cost|spec|compare|recommend|noise|battery|compatible|difference|stock)\b/.test(q)) {
    sources.push(...matched.map(p => ({id:p.id, title:p.name, quote:`${p.name}: ${money(p.price)}. ${p.stock > 0 ? "In stock" : "Currently out of stock"}. ${Object.entries(p.specs).map(([k,v])=>`${k}: ${v}`).join(". ")}.`} )));
  }
  if (!sources.length) return { text: "I don’t have enough information in our catalogue or store policies to answer that reliably. Try a product name, ask about shipping or returns, or choose ‘Talk to the team’ for help.", sources: [], handoff: false, method: "insufficient_evidence" };
  return { text: sources.map(s => s.quote).join("\n\n"), sources, handoff: false, method: "source_search" };
}

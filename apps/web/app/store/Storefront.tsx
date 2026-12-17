"use client";
import Link from "next/link";

import { useEffect, useRef, useState, type ReactNode, type FormEvent } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, Check, CheckCircle2, ChevronDown, Headphones,
  LifeBuoy, Menu, MessageCircle, Minus, Package, Plus, Search, Send, ShieldCheck,
  ShoppingBag, Sparkles, Truck, Waves, X } from "lucide-react";
import { categories, money, products, publicPolicies, type Product } from "./catalog";
import { shopRequest, type ChatSnapshot, type ShopOrder } from "./types";
import "./storefront.css";
import { Feedback, RecoveryTools, ReturnTools } from "./CustomerTools";

type Cart = { productId: string; quantity: number }[];
function Modal({ children, label, onClose, className = "" }: { children: ReactNode; label: string; onClose: () => void; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className={`hb-dialog ${className}`} aria-label={label}
    onCancel={onClose} onClick={e=>{ if(e.target===ref.current) onClose(); }}>
    {children}
  </dialog>;
}
export function Storefront({ productSlug }: { productSlug?: string }) {
  const product = products.find(p=>p.id===productSlug);
  const [category,setCategory]=useState("All products");
  const [search,setSearch]=useState("");
  const [sort,setSort]=useState("featured");
  const [cart,setCart]=useState<Cart>([]);
  const [ready,setReady]=useState(false);
  const [panel,setPanel]=useState<"cart"|"orders"|"policies"|null>(null);
  const [chatOpen,setChatOpen]=useState(false);
  const [chat,setChat]=useState<ChatSnapshot|null>(null);
  const [draft,setDraft]=useState("");
  const [busy,setBusy]=useState(false);
  const [checkingOut,setCheckingOut]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [placed,setPlaced]=useState<ShopOrder|null>(null);
  const checkoutId=useRef<string|null>(null);
  const pendingMessage=useRef<{id:string;text:string}|null>(null);
  const scroll=useRef<HTMLDivElement>(null);
  const [mobileMenu,setMobileMenu]=useState(false);
  useEffect(()=>{
    const hydrate = setTimeout(()=>{
    try {
      const saved=JSON.parse(localStorage.getItem("harbor-cart-v1")||"[]");
      if(Array.isArray(saved)) {
        const seen=new Set<string>();
        setCart(saved.filter(i=>{
          const p=products.find(p=>p.id===i.productId);
          if(!p||!p.stock||seen.has(p.id)||!Number.isInteger(i.quantity)||i.quantity<1)return false;
          seen.add(p.id); i.quantity=Math.min(i.quantity,5,p.stock);return true;
        }));
      }
    } catch { /* A damaged saved cart is safely replaced. */ }
    setReady(true);
    const c=new URLSearchParams(window.location.search).get("category");
    if(c&&categories.includes(c))setCategory(c);
    },0);
    shopRequest<ChatSnapshot>().then(setChat).catch(()=>{});
    return ()=>clearTimeout(hydrate);
  },[]);
  useEffect(()=>{if(ready) localStorage.setItem("harbor-cart-v1",JSON.stringify(cart));},[cart,ready]);
  useEffect(()=>{
    if(panel!=="orders") return;
    let active = true;
    const refresh = () => shopRequest<ChatSnapshot>().then(result => { if(active) setChat(result); }).catch(error => { if(active) setError(error.message); });
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => { active = false; clearInterval(timer); };
  },[panel]);
  useEffect(()=>{if(!notice)return;const t=setTimeout(()=>setNotice(""),3000);return()=>clearTimeout(t);},[notice]);
  useEffect(()=>{
    if(!chatOpen)return;
    const refresh=()=>shopRequest<ChatSnapshot>().then(setChat).catch(()=>{});
    void refresh(); const timer=setInterval(refresh,3500);return()=>clearInterval(timer);
  },[chatOpen]);
  useEffect(()=>{scroll.current?.scrollTo({top:scroll.current.scrollHeight,behavior:"smooth"});},[chat?.messages.length,chatOpen,busy]);
  const count=cart.reduce((n,i)=>n+i.quantity,0);
  const subtotal=cart.reduce((n,i)=>n+(products.find(p=>p.id===i.productId)?.price||0)*i.quantity,0);
  const shipping=subtotal>=3000||!subtotal?0:150;
  let filtered=products.filter(p=>(category==="All products"||p.category===category)&&`${p.name} ${p.description} ${p.features.join(" ")}`.toLowerCase().includes(search.toLowerCase()));
  if(sort==="price-asc")filtered=[...filtered].sort((a,b)=>a.price-b.price);
  if(sort==="price-desc")filtered=[...filtered].sort((a,b)=>b.price-a.price);
  const browse=(cat="All products")=>{setCategory(cat);setMobileMenu(false);if(productSlug){window.location.href=`/?category=${encodeURIComponent(cat)}#shop`;return;}requestAnimationFrame(() => document.getElementById("shop")?.scrollIntoView({behavior:"smooth"}));};

  function add(p:Product){
    checkoutId.current=null;
    setCart(items=>{const current=items.find(i=>i.productId===p.id);if((current?.quantity||0)>=Math.min(5,p.stock)){setNotice("You can add up to 5 of each item.");return items;}
      return current?items.map(i=>i.productId===p.id?{...i,quantity:i.quantity+1}:i):[...items,{productId:p.id,quantity:1}];});
    setNotice(`${p.name.replace("Harbor ","")} added to your bag`);
  }
  function quantity(id:string,change:number){checkoutId.current=null;setCart(items=>items.map(i=>i.productId===id?{...i,quantity:Math.min(5,products.find(p=>p.id===id)!.stock,i.quantity+change)}:i).filter(i=>i.quantity>0));}
  async function checkout(){
    if(!cart.length||checkingOut)return;
    setCheckingOut(true);setError("");checkoutId.current??=crypto.randomUUID();
    try{const snapshot=await shopRequest<ChatSnapshot>("checkout",{items:cart,requestId:checkoutId.current});setChat(snapshot);setPlaced(snapshot.orders[0]);setCart([]);checkoutId.current=null;}
    catch(e){setError(e instanceof Error?e.message:"Checkout is unavailable.");}finally{setCheckingOut(false);}
  }
  async function send(text:string){
    if(!text.trim()||busy)return;
    setBusy(true);setError("");setChatOpen(true);
    const pending=pendingMessage.current?.text===text ? pendingMessage.current : {id:crypto.randomUUID(),text};pendingMessage.current=pending;
    try{const snapshot=await shopRequest<ChatSnapshot>("chat",{text,productId:product?.id,requestId:pending.id});setChat(snapshot);setDraft("");pendingMessage.current=null;}
    catch(e){setDraft(text);setError(e instanceof Error?e.message:"Your message could not be saved.");}finally{setBusy(false);}
  }
  function card(p:Product){return <article className="hb-product" key={p.id}>
    <a href={`/products/${p.id}`} className={`hb-product-image hb-image-${p.id}`}><span className="hb-product-label">{p.label}</span>
      {/* Local editorial photos are illustrative; the catalogue is the spec authority. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/harbor/${p.image}`} alt={p.name} loading="lazy"/><span className="hb-view-product">Explore product <ArrowRight size={16}/></span></a>
    <div className="hb-product-info"><div><small>{p.category} <span>· {p.color}</span></small><h3><a href={`/products/${p.id}`}>{p.name.replace("Harbor ","")}</a></h3><p>{money(p.price)}</p></div>
      <button className="hb-add" disabled={!p.stock} onClick={()=>add(p)} aria-label={`Add ${p.name} to bag`}>{p.stock?<Plus size={19}/>:<span>Sold out</span>}</button></div>
  </article>;}
  return <div className="hb-store">
    <a href="#main" className="hb-skip">Skip to content</a>
    <div className="hb-announcement"><span>Good things, delivered. Free shipping on orders ₱3,000+</span><span className="hb-demo-pill">A working portfolio demo</span></div>
    <header className="hb-header"><Link prefetch={false} href="/" className="hb-brand" aria-label="Harbor Electronics home"><Waves strokeWidth={2.5}/><span>harbor<span className="hb-brand-dot">.</span></span></Link>
      <nav className={mobileMenu?"hb-nav hb-nav-open":"hb-nav"} id="store-navigation" aria-label="Store navigation">
        <button onClick={()=>browse()}>Shop all</button><button onClick={()=>browse("Audio")}>Audio</button><button onClick={()=>browse("Workspace")}>Workspace</button><button onClick={()=>browse("Accessories")}>Accessories</button>
      </nav>
      <div className="hb-header-actions"><button className="hb-help-link" onClick={()=>{setChatOpen(true);setPanel(null);}}><MessageCircle size={17}/>Ask Harbor</button>
        <button className="hb-icon" aria-label="My demo orders" onClick={()=>{setPanel("orders");setError("");void shopRequest<ChatSnapshot>().then(setChat).catch(e=>setError(e.message));}}><Package size={21}/></button>
        <button className="hb-bag-button" onClick={()=>{setPanel("cart");setError("");setPlaced(null);}} aria-label={`Shopping bag, ${count} items`}><ShoppingBag size={20}/><span className="hb-bag-label">Bag</span><span className="hb-bag-count">{count}</span></button>
        <button className="hb-icon hb-mobile-toggle" aria-label="Toggle navigation" aria-expanded={mobileMenu} aria-controls="store-navigation" onClick={()=>setMobileMenu(v=>!v)}>{mobileMenu?<X/>:<Menu/>}</button></div>
    </header>
    <main id="main">
    {!productSlug && <>
      <section className="hb-hero">
        <div className="hb-hero-copy"><div className="hb-eyebrow"><span/>THOUGHTFULLY CHOSEN. EVERYDAY READY.</div>
          <h1>Good tech.<br/>Better <em>everyday.</em></h1><p>Little upgrades. A big difference.<br/>Discover tech that fits your life, beautifully.</p>
          <button className="hb-button hb-button-dark" onClick={()=>browse()}>Find your everyday <ArrowRight size={18}/></button>
          <a className="hb-hero-help" href="#help">Not sure where to start? <span>Ask Harbor <ArrowRight size={14}/></span></a>
          <div className="hb-hero-caption"><span>01 / THE EVERYDAY COLLECTION</span><ArrowDown size={16}/></div>
        </div>
        <div className="hb-hero-visual">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/harbor/headphones.jpg" alt="Black over-ear headphones on a warm yellow background" className="hb-hero-image" fetchPriority="high"/>
          <div className="hb-hero-tag"><Headphones size={17}/><span>A LITTLE LESS NOISE.<br/>A LOT MORE YOU.</span></div>
          <Link prefetch={false} href="/products/wireless-headphones" className="hb-hero-product"><span><small>YOUR NEW QUIET PLACE</small><strong>Wireless Headphones</strong><span>{money(2490)}</span></span><span className="hb-round-arrow"><ArrowRight/></span></Link>
        </div>
      </section>
      <div className="hb-benefits"><div><Truck/><span><strong>A little closer, a little sooner</strong><small>3–5 business day standard delivery</small></span></div><div><ShieldCheck/><span><strong>Made for peace of mind</strong><small>365-day limited warranty</small></span></div><div><MessageCircle/><span><strong>Good questions welcome</strong><small>Helpful answers, right here</small></span></div></div>
      <section id="shop" className="hb-catalogue"><div className="hb-section-heading"><div><span className="hb-eyebrow">LESS SEARCHING. MORE FINDING.</span><h2>Your next everyday essential.</h2></div><p>For the way you listen, work, and unwind.<br/>A small collection. Plenty of possibilities.</p></div>
        <div className="hb-catalogue-toolbar"><div className="hb-category-tabs" role="group" aria-label="Filter products by category">{categories.map(c=><button key={c} aria-pressed={category===c} onClick={()=>setCategory(c)} className={category===c?"hb-selected":""}>{c}</button>)}</div>
          <label className="hb-sort"><span className="hb-sr-only">Sort products</span><select value={sort} onChange={e=>setSort(e.target.value)}><option value="featured">Featured</option><option value="price-asc">Price: low to high</option><option value="price-desc">Price: high to low</option></select><ChevronDown size={14}/></label></div>
        <div className="hb-search-row"><label><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Find something good…" aria-label="Search products"/>{search&&<button className="hb-icon" aria-label="Clear search" onClick={()=>setSearch("")}><X size={15}/></button>}</label><span>{filtered.length} thoughtfully chosen products</span></div>
        <div className="hb-product-grid">{filtered.map(card)}</div>{!filtered.length&&<div className="hb-empty"><Search/><h3>No products found</h3><p>Try another search or explore a different category.</p><button className="hb-button" onClick={()=>{setSearch("");setCategory("All products");}}>See all products</button></div>}
      </section>
      <section className="hb-editorial"><div className="hb-editorial-photo">{/* eslint-disable-next-line @next/next/no-img-element */}<img src="/harbor/hero.jpg" loading="lazy" alt="A calm, sunlit workspace with a laptop and plants"/><span>MAKE SPACE FOR A BETTER EVERYDAY.</span></div><div className="hb-editorial-copy"><span className="hb-eyebrow">A LITTLE MORE INTENTION.</span><h2>Your space.<br/>Your kind of flow.</h2><p>A comfortable corner. A clearer screen. The perfect playlist. Build a setup that feels a little more like you.</p><button className="hb-button hb-button-dark" onClick={()=>browse("Workspace")}>Make yourself at home <ArrowRight size={17}/></button></div></section>
    </>}
    {productSlug && (product ? <section className="hb-detail"><Link prefetch={false} className="hb-back" href="/#shop"><ArrowLeft size={15}/> Back to the collection</Link><div className="hb-detail-grid"><div className={`hb-detail-image hb-image-${product.id}`}>{/* eslint-disable-next-line @next/next/no-img-element */}<img src={`/harbor/${product.image}`} alt={product.name}/><span className="hb-product-label">{product.label}</span></div><div className="hb-detail-info"><span className="hb-eyebrow">{product.category.toUpperCase()} / THE HARBOR COLLECTION</span><h1>{product.name.replace("Harbor ","")}</h1><p className="hb-detail-tagline">{product.shortName}</p><strong className="hb-detail-price">{money(product.price)}</strong><p className="hb-detail-description">{product.description}</p><ul>{product.features.map(f=><li key={f}><Check size={16}/>{f}</li>)}</ul><div className="hb-detail-color"><span style={{background:product.color==="Cloud"||product.color==="Pearl"?"#e4e4da":"#333a35"}}/> {product.color}<small>{product.stock?"In stock · ready for your demo bag":"Currently out of stock"}</small></div><button className="hb-button hb-button-dark hb-full" disabled={!product.stock} onClick={()=>add(product)}>{product.stock?"Add to bag":"Sold out"}<ShoppingBag size={18}/></button><button className="hb-button hb-full hb-button-outline" onClick={()=>{setChatOpen(true);setDraft(`Tell me about the ${product.name}.`);}}><Sparkles size={17}/>A question about this? Ask Harbor</button><div className="hb-detail-delivery"><Truck size={17}/><span>₱150 shipping · Free on orders ₱3,000+</span></div><details open><summary>Good to know <Plus size={15}/></summary><dl>{Object.entries(product.specs).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></details><details><summary>Shipping, returns & warranty <Plus size={15}/></summary><p>Standard delivery takes 3–5 business days. Request a return within 30 calendar days after delivery. Limited warranty: 365 days. All requests are reviewed by staff. This demo does not ship products.</p></details></div></div><div className="hb-section-heading hb-related"><h2>Good things go together.</h2><Link prefetch={false} href="/#shop">Explore the collection <ArrowRight size={16}/></Link></div><div className="hb-product-grid">{products.filter(p=>p.id!==product.id).slice(0,4).map(card)}</div></section>:<section className="hb-empty"><h1>That product isn’t in our collection.</h1><Link prefetch={false} className="hb-button" href="/">Explore the store</Link></section>)}
    <section className="hb-help-banner" id="help"><span className="hb-help-emblem"><Sparkles size={30}/></span><div><span className="hb-eyebrow">MEET YOUR SHOPPING SIDEKICK.</span><h2>A good answer changes everything.</h2><p>Compare the details. Find your fit. Get to know the fine print.<br/>Harbor’s assistant is here to help you feel sure.</p></div><button className="hb-button hb-button-dark" onClick={()=>{setChatOpen(true);setPanel(null);}}>Let’s find your answer <MessageCircle size={18}/></button></section>
    </main>
    <footer className="hb-footer"><div className="hb-footer-top"><div><Link prefetch={false} href="/" className="hb-brand"><Waves/><span>harbor.</span></Link><p>Good tech. Better everyday.</p></div><div><strong>THE COLLECTION</strong><button onClick={()=>browse("Audio")}>Audio</button><button onClick={()=>browse("Workspace")}>Workspace</button><button onClick={()=>browse("Accessories")}>Accessories</button></div><div><strong>HERE TO HELP</strong><button onClick={()=>setPanel("policies")}>Shipping & returns</button><button onClick={()=>setPanel("orders")}>My demo orders</button><button onClick={()=>setChatOpen(true)}>Talk to Harbor</button></div><div className="hb-footer-note"><span>BUILT WITH A LITTLE INTELLIGENCE.</span><p>A fictional store. A working shopping experience.<br/>Explore the assistant, try a demo order, and see how the team handles a handoff.</p><a href="/inbox">Open the staff inbox <ArrowRight size={14}/></a></div></div><div className="hb-footer-bottom"><span>© {new Date().getFullYear()} Harbor Electronics · A portfolio project by Daniel Marco Rafanan</span><span>Illustrative photography. Fictional products. No real payments.</span><a href="/portfolio">Behind the project <ArrowRight size={12}/></a></div></footer>
    {notice&&!chatOpen&&!panel&&<div className="hb-toast" role="status"><CheckCircle2 size={18}/>{notice}<button onClick={()=>{setPanel("cart");setPlaced(null);}}>View bag <ArrowRight size={14}/></button></div>}
    {!chatOpen&&<button className="hb-chat-launcher" aria-label="Ask Harbor" onClick={()=>{setChatOpen(true);setError("");}}><span className="hb-chat-icon"><MessageCircle size={22}/></span><span>Good questions?<strong>Ask Harbor.</strong></span><Plus size={17}/></button>}
    {chatOpen&&<section className="hb-chat" aria-label="Harbor shopping assistant"><header><span className="hb-chat-avatar"><Waves size={23}/></span><div><strong>Ask Harbor<span/></strong><small>{chat?.session.mode==="human"?"You’re talking with the team":chat?.session.mode==="waiting"?"Waiting for the team":chat?.assistant||"Your shopping sidekick"}</small></div><button className="hb-icon" aria-label="Close chat" onClick={()=>{setChatOpen(false);setError("");}}><X size={20}/></button></header>
      <div className="hb-chat-messages" ref={scroll} role="log" aria-live="polite"><div className="hb-chat-intro"><span><Sparkles size={20}/></span><h3>A little help finding your thing?</h3><p>Ask about products, delivery, or returns. I’ll show you where the answer comes from.</p></div>
        {!chat?.messages.length&&<div className="hb-chat-suggestions">{["Which headphones have noise cancellation?","What’s your return policy?","What’s good for a desk setup?"].map(q=><button key={q} disabled={busy} onClick={()=>void send(q)}>{q}<ArrowRight size={13}/></button>)}</div>}
        {chat?.messages.map(m=><article key={m.id} className={`hb-chat-message hb-chat-${m.role}`}><small>{m.role==="customer"?"You":m.role==="staff"?"Harbor team":"Harbor assistant"}</small><p>{m.text}</p>{m.sources.length>0&&<details><summary><ShieldCheck size={12}/> {m.sources.length} supporting {m.sources.length===1?"source":"sources"}<ChevronDown size={12}/></summary>{m.sources.map(s=><div className="hb-chat-source" key={s.id}><strong>{s.title}</strong><p>{s.quote}</p>{products.some(p=>p.id===s.id)&&<a href={`/products/${s.id}`}>View product <ArrowRight size={11}/></a>}</div>)}</details>}{m.role!=="customer"&&<Feedback key={`${chat.session.id}:${m.id}`} messageId={m.id} initial={chat.feedback?.find(f=>f.message_id===m.id)?.rating}/>}</article>)}
        {busy&&<div className="hb-chat-thinking"><span/><span/><span/> Finding your answer…</div>}
        {chat?.session.mode==="waiting"&&<p className="hb-chat-handoff"><LifeBuoy size={15}/>Your conversation is saved for the team. You can keep adding details here.</p>}
      </div>
      {chat?.session.mode==="resolved"&&<div className="hb-customer-tools"><Feedback resolution initial={chat.feedback?.find(f=>f.message_id===null)?.rating}/></div>}
      {error&&<div className="hb-chat-error" role="alert">{error}</div>}
      <form onSubmit={(e:FormEvent)=>{e.preventDefault();void send(draft);}} className="hb-chat-form"><label className="hb-sr-only" htmlFor="harbor-message">Your message</label><input id="harbor-message" placeholder="What’s on your mind?" maxLength={1500} value={draft} onChange={e=>setDraft(e.target.value)} disabled={busy}/><button disabled={busy||!draft.trim()} aria-label="Send message"><Send size={18}/></button></form><div className="hb-chat-bottom"><span>Answers from our catalogue & policies</span><button disabled={busy||chat?.session.mode==="waiting"||chat?.session.mode==="human"} onClick={()=>void send("I’d like to speak to a person.")}>Talk to the team</button></div>
    </section>}
    {panel&&<Modal label={panel==="cart"?"Your shopping bag":panel==="orders"?"My demo orders":"Store policies"} className="hb-side-panel" onClose={()=>{setPanel(null);setError("");}}><header className="hb-panel-header"><span className="hb-eyebrow">THE GOOD STUFF</span><button className="hb-icon" aria-label="Close panel" onClick={()=>{setPanel(null);setError("");}}><X/></button><h2>{panel==="cart"?placed?"A good choice." :`Your bag (${count})`:panel==="orders"?"Your demo orders":"Here to help."}</h2></header>
      {error&&<p className="hb-panel-error" role="alert">{error}</p>}
      {panel==="cart"&&(placed?<div className="hb-order-success"><CheckCircle2 size={48}/><h3>Your demo order is saved.</h3><p>{placed.id}</p><p>No payment was taken. No products will be shipped.</p><div>{placed.items.map(i=><p key={i.productId}><span>{i.name} × {i.quantity}</span><strong>{money(i.price*i.quantity)}</strong></p>)}<p><span>Shipping</span><strong>{placed.shipping?money(placed.shipping):"Free"}</strong></p><p><span>Total</span><strong>{money(placed.subtotal+placed.shipping)}</strong></p></div><button className="hb-button hb-button-dark hb-full" onClick={()=>{setPanel("orders");setPlaced(null);}}>View my orders <ArrowRight size={16}/></button><button className="hb-button hb-full" onClick={()=>setPanel(null)}>Keep exploring</button></div>:cart.length?<><div className="hb-shipping-progress"><Truck size={18}/><span>{subtotal>=3000?"Good news. Shipping’s on us.":`You’re ${money(3000-subtotal)} away from free shipping.`}</span><div><span style={{width:`${Math.min(100,subtotal/3000*100)}%`}}/></div></div><div className="hb-cart-items">{cart.map(i=>{const p=products.find(p=>p.id===i.productId)!;return <article key={p.id}>{/* eslint-disable-next-line @next/next/no-img-element */}<img src={`/harbor/${p.image}`} alt={p.name}/><div><a href={`/products/${p.id}`}>{p.name.replace("Harbor ","")}</a><small>{p.color}</small><div className="hb-quantity"><button disabled={checkingOut} aria-label={`Decrease ${p.name} quantity`} onClick={()=>quantity(p.id,-1)}><Minus size={13}/></button><span>{i.quantity}</span><button disabled={checkingOut||i.quantity>=5||i.quantity>=p.stock} aria-label={`Increase ${p.name} quantity`} onClick={()=>quantity(p.id,1)}><Plus size={13}/></button></div></div><strong>{money(p.price*i.quantity)}</strong></article>;})}</div><div className="hb-checkout"><p><span>Subtotal</span><strong>{money(subtotal)}</strong></p><p><span>Shipping</span><strong>{shipping?money(shipping):"On us"}</strong></p><p className="hb-total"><span>Total</span><strong>{money(subtotal+shipping)}</strong></p><button className="hb-button hb-button-dark hb-full" disabled={checkingOut} onClick={()=>void checkout()}>{checkingOut?"Saving your demo order…":"Place demo order"}<ArrowRight size={18}/></button><small><ShieldCheck size={13}/>Simulated checkout. No payment or personal details needed.</small></div></>:<div className="hb-empty"><ShoppingBag size={42}/><h3>Room for something good.</h3><p>Your bag is empty. Find your next everyday essential.</p><button className="hb-button hb-button-dark" onClick={()=>{setPanel(null);browse();}}>Explore the collection <ArrowRight size={15}/></button></div>)}
      {panel==="orders"&&<div className="hb-orders">{chat?.orders.length?chat.orders.map(o=><article key={o.id}><div><strong>{o.id}</strong><span>Demo order saved</span></div><small>{new Date(o.created_at).toLocaleDateString("en-PH",{dateStyle:"medium"})}</small>{o.items.map(i=><p key={i.productId}><span>{i.name} × {i.quantity}</span><strong>{money(i.price*i.quantity)}</strong></p>)}<p><span>Shipping</span><strong>{o.shipping?money(o.shipping):"Free"}</strong></p><p><span>Total</span><strong>{money(o.subtotal+o.shipping)}</strong></p><small>Simulated order · No payment taken · No shipment</small><ReturnTools order={o} chat={chat} onChange={setChat}/></article>):<div className="hb-empty"><Package size={36}/><h3>No orders here yet.</h3><p>Your demo orders from this browser will appear here.</p></div>}<RecoveryTools onRestore={setChat}/></div>}
      {panel==="policies"&&<div className="hb-policy-list">{publicPolicies.map(p=><article key={p.id}><span className="hb-eyebrow">HARBOR / {p.id.toUpperCase()}</span><h3>{p.title}</h3><p>{p.text}</p></article>)}</div>}
    </Modal>}
  </div>;
}

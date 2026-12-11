import { notFound } from "next/navigation";
import { products } from "../../store/catalog";
import { Storefront } from "../../store/Storefront";
export async function generateMetadata({ params }: { params: Promise<{slug:string}> }) {
  const {slug}=await params;
  const product=products.find(p=>p.id===slug);
  return {title:product ? `${product.name} — Harbor Electronics` : "Product not found — Harbor Electronics"};
}
export default async function ProductPage({params}:{params:Promise<{slug:string}>}) {
  const {slug}=await params;
  if(!products.some(p=>p.id===slug))notFound();
  return <Storefront productSlug={slug}/>;
}

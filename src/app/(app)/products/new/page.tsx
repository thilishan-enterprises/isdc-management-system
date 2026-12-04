import { Suspense } from "react";
import { inventoryAccess } from "@/lib/inventory-views";
import { ProductEditor } from "../product-forms";
export default function NewProduct() { return <Suspense fallback={<p role="status">Loading product…</p>}><Content /></Suspense>; }
async function Content() { await inventoryAccess(); return <ProductEditor />; }

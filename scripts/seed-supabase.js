import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { getEnv, isSupabaseAdminConfigured } from "../lib/env.js";
import { getAdminSupabase } from "../lib/supabase.js";

function slugify(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 110);
}

/**
 * Extracts DEPARTMENTS, TYPES, CATALOG, SUB_LABEL, ACCESSORY_ORDER, priceFor, and PRODUCT_PHOTOS
 * cleanly from index.html and assets/product-photos.js so seeded DB records match the storefront 1:1.
 */
export function loadStorefrontCatalogData(rootDir = process.cwd()) {
  const html = fs.readFileSync(path.join(rootDir, "index.html"), "utf8");
  const photosJs = fs.readFileSync(path.join(rootDir, "assets", "product-photos.js"), "utf8");

  const extractBlock = (startMarker, endMarker) => {
    const start = html.indexOf(startMarker);
    const end = html.indexOf(endMarker, start);
    if (start < 0 || end < 0) throw new Error(`Failed to locate ${startMarker} in index.html`);
    return html.slice(start, end);
  };

  const script = `
    ${photosJs}
    ${extractBlock("const DEPARTMENTS = [", "/* Phase 12:")}
    ${extractBlock("const CATALOG=[", "const QUALITY_TIERS=")}
    ${extractBlock("const SUB_LABEL=", "const DEALS=")}
    ${extractBlock("const ACCESSORY_ORDER=", "const HIDDEN_DEPTS=")}
    ${extractBlock("function priceFor(", "function cartSubtotal()")}
    globalThis.__DATA__ = { DEPARTMENTS, TYPES, CATALOG, SUB_LABEL, ACCESSORY_ORDER, priceFor, PRODUCT_PHOTOS, EXAMPLE_PHOTOS };
  `;
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(script, sandbox);
  return sandbox.__DATA__;
}

async function seed() {
  if (!isSupabaseAdminConfigured()) {
    console.error("Missing SUPABASE_URL, SUPABASE_ANON_KEY, or SUPABASE_SERVICE_ROLE_KEY in .env / .env.local");
    process.exit(1);
  }

  const db = getAdminSupabase();
  const data = loadStorefrontCatalogData();
  const { DEPARTMENTS, TYPES, CATALOG, SUB_LABEL, ACCESSORY_ORDER, priceFor, PRODUCT_PHOTOS } = data;

  console.log("Seeding categories...");
  const categoryMap = new Map();

  for (let idx = 0; idx < ACCESSORY_ORDER.length; idx++) {
    const deptId = ACCESSORY_ORDER[idx];
    const dept = DEPARTMENTS.find((d) => d.id === deptId);
    if (!dept) continue;
    const slug = slugify(`${deptId}-${dept.name}`);
    const navPhoto = data.EXAMPLE_PHOTOS?.navigation?.[`#/category/${deptId}`]?.src || "";

    const { data: cat, error } = await db
      .from("categories")
      .upsert(
        {
          slug,
          name: dept.name,
          department_code: deptId,
          description: SUB_LABEL[deptId] || dept.name,
          image_url: navPhoto,
          sort_order: idx + 1,
          is_active: true
        },
        { onConflict: "slug" }
      )
      .select("id, slug, department_code")
      .single();
    if (error) throw error;
    categoryMap.set(deptId, cat.id);
  }

  console.log(`Seeded ${categoryMap.size} categories.`);
  console.log("Seeding sellable demo product types and catalog models...");

  let productCount = 0;
  let variantCount = 0;

  // 1. Seed core sellable TYPES (non-generated t01..t128)
  const coreTypes = TYPES.filter((t) => !t.id.startsWith("s") && categoryMap.has(t.dept));
  for (const t of coreTypes) {
    const categoryId = categoryMap.get(t.dept);
    const pricePkr = priceFor(t.dept, t.sub, t.name, "Mid-range");
    const compareAt = pricePkr > 0 ? pricePkr + (pricePkr >= 10000 ? 500 : pricePkr >= 2000 ? 200 : 150) : null;
    const ex = data.EXAMPLE_PHOTOS?.types?.[t.id];
    const imageUrl = ex?.src || "";
    const sku = `PG-${t.id.toUpperCase()}`;
    const slug = slugify(`${t.id}-${t.name}`);

    const { data: prod, error } = await db
      .from("products")
      .upsert(
        {
          category_id: categoryId,
          sku,
          slug,
          brand: "ProjectGenesis",
          model: t.sub || t.dept,
          name: t.name,
          description: (t.verify || []).join(" · "),
          price_pkr: pricePkr,
          compare_at_price_pkr: compareAt,
          is_featured: ["t01", "t15", "t02", "t34", "t69", "t78", "t85"].includes(t.id),
          is_active: true,
          metadata: { source: "TYPES", typeId: t.id, dept: t.dept, sub: t.sub || "" }
        },
        { onConflict: "sku" }
      )
      .select("id")
      .single();
    if (error) throw error;

    await db.from("inventory").upsert(
      { product_id: prod.id, stock_qty: 25, reserved_qty: 0, low_stock_threshold: 5 },
      { onConflict: "product_id" }
    );

    if (imageUrl) {
      await db.from("product_images").delete().eq("product_id", prod.id);
      await db.from("product_images").insert({
        product_id: prod.id,
        url: imageUrl,
        alt_text: t.name,
        is_primary: true,
        sort_order: 0
      });
    }
    productCount++;
  }

  // 2. Seed CATALOG models across active accessory departments
  for (let di = 0; di < DEPARTMENTS.length; di++) {
    const deptId = DEPARTMENTS[di].id;
    const categoryId = categoryMap.get(deptId);
    if (!categoryId) continue;

    const subs = CATALOG[di] || [];
    for (let si = 0; si < subs.length; si++) {
      const [subName, subVariants = [], brands = []] = subs[si];
      for (let bi = 0; bi < brands.length; bi++) {
        const brandEntry = brands[bi];
        const brandFull = brandEntry[0];
        const brandShort = brandFull.split(" / ")[0].replace(/\s*\(.*\)\s*$/, "");
        const seriesList = brandEntry[1] || [];

        const pushModel = async (skuSuffix, seriesName, modelName, rawVariant = "") => {
          const cleanModel = String(modelName).replace(/\s*\((index-observed|verify)\)\s*/g, "");
          let displayName;
          if (/^Covers - /.test(subName)) {
            if (seriesName === "iPhone") displayName = `iPhone ${cleanModel} Cover`;
            else if (/^Galaxy/.test(seriesName) && !/^(Galaxy|Z )/.test(cleanModel)) displayName = `Samsung Galaxy ${cleanModel} Cover`;
            else if (seriesName === "Redmi Note" || seriesName === "Redmi") displayName = `Redmi ${cleanModel} Cover`;
            else if (seriesName === "POCO") displayName = `POCO ${cleanModel} Cover`;
            else displayName = `${brandShort} ${cleanModel} Cover`;
          } else if (rawVariant) {
            displayName = `${brandShort} — ${rawVariant}`;
          } else {
            displayName = cleanModel.toLowerCase().startsWith(brandShort.toLowerCase()) ? cleanModel : `${brandShort} ${cleanModel}`;
          }

          const sku = `PG-${deptId}-${si}-${bi}-${skuSuffix}`;
          const slug = slugify(`${deptId}-${si}-${bi}-${skuSuffix}-${displayName}`);
          const pricePkr = priceFor(deptId, subName, displayName, "Mid-range");
          const compareAt = pricePkr > 0 ? pricePkr + (pricePkr >= 10000 ? 500 : pricePkr >= 2000 ? 200 : 150) : null;
          const exactPhoto = PRODUCT_PHOTOS[displayName]?.src || data.EXAMPLE_PHOTOS?.models?.[displayName] && Object.values(data.EXAMPLE_PHOTOS.models[displayName])[0]?.src || "";

          const { data: prod, error } = await db
            .from("products")
            .upsert(
              {
                category_id: categoryId,
                sku,
                slug,
                brand: brandShort,
                model: cleanModel,
                name: displayName,
                description: `${brandFull} · ${subName}${seriesName ? ` · ${seriesName}` : ""}`,
                price_pkr: pricePkr,
                compare_at_price_pkr: compareAt,
                is_featured: false,
                is_active: true,
                metadata: { dept: deptId, si, bi, sub: subName, series: seriesName }
              },
              { onConflict: "sku" }
            )
            .select("id")
            .single();
          if (error) throw error;

          await db.from("inventory").upsert(
            { product_id: prod.id, stock_qty: 20, reserved_qty: 0, low_stock_threshold: 5 },
            { onConflict: "product_id" }
          );

          if (exactPhoto) {
            await db.from("product_images").delete().eq("product_id", prod.id);
            await db.from("product_images").insert({
              product_id: prod.id,
              url: exactPhoto,
              alt_text: displayName,
              is_primary: true,
              sort_order: 0
            });
          }

          if (!rawVariant && subVariants.length) {
            const varRows = subVariants.map((vName, vIdx) => {
              const vp = priceFor(deptId, subName, `${cleanModel} ${vName}`, "Mid-range");
              const vPhoto =
                data.EXAMPLE_PHOTOS?.models?.[displayName]?.[vName]?.src ||
                exactPhoto ||
                "";
              return {
                product_id: prod.id,
                name: vName,
                sku: `${sku}-V${vIdx + 1}`,
                price_pkr: vp,
                image_url: vPhoto,
                stock_qty: 15
              };
            });
            await db.from("product_variants").upsert(varRows, { onConflict: "product_id,name" });
            variantCount += varRows.length;
          }
          productCount++;
        };

        if (seriesList.length) {
          for (let seri = 0; seri < seriesList.length; seri++) {
            const [serName, models] = seriesList[seri];
            for (let mi = 0; mi < models.length; mi++) {
              await pushModel(`${seri}-${mi}`, serName, models[mi]);
            }
          }
        } else {
          for (let vi = 0; vi < subVariants.length; vi++) {
            await pushModel(`V-${vi}`, "", subVariants[vi], subVariants[vi]);
          }
        }
      }
    }
  }

  console.log(`Seed complete: ${productCount} products and ${variantCount} variants synced (bucket: ${getEnv().storageBucket}).`);
}

if (process.argv[1]?.endsWith("seed-supabase.js")) {
  seed().catch((err) => {
    console.error("Seed error:", err);
    process.exit(1);
  });
}

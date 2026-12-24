import { changedFields } from "@/services/shared/inventory";
import { CATEGORY_PATH_SEPARATOR } from "./asset-categories-constant";
import type { AssetCategoryFormValues } from "./asset-categories.schema";
import type {
  AssetCategoryInput,
  AssetCategoryNode,
  AssetCategoryRecord,
  AssetCategoryUpdateInput,
} from "./asset-categories-type";

/** The asset categories' pure helpers: plain data in, plain data out. */

/** The flat list as a tree, siblings in the list's order. A category whose parent is not in the
 * list (the list was cut short) shows at the top level, so no loaded category is left out. */
export function buildCategoryTree(records: readonly AssetCategoryRecord[]): AssetCategoryNode[] {
  const nodes = new Map<string, AssetCategoryNode>(
    records.map((record) => [record.id, { record, children: [] }]),
  );
  const roots: AssetCategoryNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.record.parent_id ? nodes.get(node.record.parent_id) : undefined;
    (parent?.children ?? roots).push(node);
  }
  return roots;
}

/** The categories `categoryId` may move under, each named by its path: every one but itself and
 * its own subcategories, at any depth. Without an id, every category. */
export function parentOptions(
  records: readonly AssetCategoryRecord[],
  categoryId?: string,
): { id: string; name: string }[] {
  const options: { id: string; name: string }[] = [];
  const visit = (nodes: readonly AssetCategoryNode[], ancestors: readonly string[]) => {
    for (const { record, children } of nodes) {
      if (record.id === categoryId) continue;
      const path = [...ancestors, record.name];
      options.push({ id: record.id, name: path.join(CATEGORY_PATH_SEPARATOR) });
      visit(children, path);
    }
  };
  visit(buildCategoryTree(records), []);
  return options;
}

export function defaultAssetCategoryFormValues(parentId = ""): AssetCategoryFormValues {
  return { name: "", parent_id: parentId, depreciation_rate: "" };
}

export function recordToAssetCategoryFormValues(
  record: AssetCategoryRecord,
): AssetCategoryFormValues {
  return {
    name: record.name,
    parent_id: record.parent_id ?? "",
    depreciation_rate: record.depreciation_rate ?? "",
  };
}

/** Form values -> the create body; a blank parent is the top level, a blank rate is none. */
export function buildAssetCategoryInput(values: AssetCategoryFormValues): AssetCategoryInput {
  return {
    name: values.name.trim(),
    parent_id: values.parent_id || null,
    depreciation_rate: values.depreciation_rate.trim() || null,
  };
}

/** An edit's PATCH body: only the fields that differ from `record`. */
export function buildAssetCategoryUpdateInput(
  values: AssetCategoryFormValues,
  record: AssetCategoryRecord,
): AssetCategoryUpdateInput {
  return changedFields(
    buildAssetCategoryInput(values),
    buildAssetCategoryInput(recordToAssetCategoryFormValues(record)),
  );
}

import { rarityRank, type Character, type CampaignSettings, type ItemInstance, type RarityLevel } from "@dm/shared";

/**
 * Items found in OTHER campaigns may be restricted by this campaign's import policy.
 * Restricted items are "stashed": still owned, but not usable (and their bonuses don't count) here.
 */
export function isItemAllowed(item: ItemInstance, policy: CampaignSettings["itemPolicy"], campaignId: string): boolean {
  if (!item.originCampaignId || item.originCampaignId === campaignId) return true;
  if (policy.mode === "all") return true;
  if (policy.mode === "none") return false;
  return rarityRank(item.rarity as RarityLevel) <= rarityRank(policy.maxRarity as RarityLevel);
}

export function campaignView(
  c: Character,
  policy: CampaignSettings["itemPolicy"],
  campaignId: string,
): { character: Character; stashed: ItemInstance[] } {
  const stashed = c.inventory.filter((i) => !isItemAllowed(i, policy, campaignId));
  if (!stashed.length) return { character: c, stashed };
  return { character: { ...c, inventory: c.inventory.filter((i) => isItemAllowed(i, policy, campaignId)) }, stashed };
}

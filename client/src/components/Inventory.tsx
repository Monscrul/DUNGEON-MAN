import type { Effect, ItemInstance } from "@dm/shared";
import { ABILITY_NAMES, SKILLS, type Skill } from "@dm/shared";
import { Badge, cx } from "./ui";

const RARITY_TONE = { common: "neutral", uncommon: "green", rare: "blue", very_rare: "purple", legendary: "gold" } as const;

export function effectText(e: Effect): string {
  switch (e.type) {
    case "ability_bonus":
      return `+${e.amount} ${ABILITY_NAMES[e.ability]}`;
    case "attack_bonus":
      return `+${e.amount} to attacks`;
    case "damage_bonus":
      return `+${e.amount} damage`;
    case "defense_bonus":
      return `+${e.amount} Defense`;
    case "save_bonus":
      return `+${e.amount} to saves`;
    case "skill_advantage":
      return `Advantage on ${SKILLS[e.skill as Skill]?.name ?? e.skill}`;
    case "resistance":
      return `Resist ${e.damageType}`;
    case "extra_damage":
      return `+${e.dice} ${e.damageType}`;
    case "heal":
      return `Heals ${e.dice}`;
    case "restore_focus":
      return `Restores ${e.amount} Focus`;
    case "focus_bonus":
      return `+${e.amount} max Focus`;
    case "hp_bonus":
      return `+${e.amount} max HP`;
    case "light":
      return "Sheds light";
    case "darkvision":
      return "Darkvision";
  }
}

export function itemSummary(i: ItemInstance): string {
  const parts: string[] = [];
  if (i.weapon) parts.push(`${i.weapon.damage} ${i.weapon.damageType}${i.weapon.twoHanded ? ", two-handed" : ""}${i.weapon.ranged ? ", ranged" : ""}`);
  if (i.armor) parts.push(`${i.armor.category} armor +${i.armor.base}`);
  if (i.shieldBonus) parts.push(`shield +${i.shieldBonus}`);
  parts.push(...i.effects.map(effectText));
  return parts.join(" · ");
}

export function InventoryList({
  items,
  stashedIds = [],
  onEquip,
  busyId,
}: {
  items: ItemInstance[];
  stashedIds?: string[];
  onEquip?: (item: ItemInstance, equipped: boolean) => void;
  busyId?: string | null;
}) {
  if (!items.length) return <p className="text-sm text-ink-400">Nothing but lint.</p>;
  const equippable = (i: ItemInstance) => i.kind === "weapon" || i.kind === "armor" || i.kind === "shield" || i.kind === "trinket";
  return (
    <ul className="divide-y divide-ink-700">
      {items.map((i) => {
        const stashed = stashedIds.includes(i.id);
        return (
          <li key={i.id} className={cx("flex items-start gap-3 py-2", stashed && "opacity-50")}>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-parchment">
                  {i.name}
                  {i.quantity > 1 && <span className="text-ink-300"> ×{i.quantity}</span>}
                </span>
                {i.rarity !== "common" && <Badge tone={RARITY_TONE[i.rarity]}>{i.rarity.replace("_", " ")}</Badge>}
                {i.equipped && !stashed && <Badge tone="gold">Equipped</Badge>}
                {stashed && <Badge tone="red">Stashed in this campaign</Badge>}
              </div>
              {itemSummary(i) && <div className="text-xs text-ink-300">{itemSummary(i)}</div>}
              {i.description && <div className="text-xs italic text-ink-400">{i.description}</div>}
              {i.origin && <div className="text-[0.7rem] text-ink-500">Found in {i.origin}</div>}
            </div>
            {onEquip && equippable(i) && (
              <button
                disabled={busyId === i.id}
                onClick={() => onEquip(i, !i.equipped)}
                className="shrink-0 rounded-md border border-ink-600 px-2 py-0.5 text-xs text-ink-200 hover:border-gold-600 disabled:opacity-50"
              >
                {i.equipped ? "Unequip" : "Equip"}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

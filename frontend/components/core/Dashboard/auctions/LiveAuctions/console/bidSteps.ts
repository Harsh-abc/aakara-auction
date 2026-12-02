import type { IncrementRule } from "@/lib/types/bidding.types";

// Mirrors backend/src/utils/bidIncrement.js — keep the two in step.

/** The house increment chart, in tenths of a decade (10–20 by 1, 20–30 by 2, 30–50 2-5-8, 50–100 by 5). */
const LADDER = [
    10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 24, 26, 28, 30, 32, 35, 38, 40, 42, 45, 48, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95,
    100,
];

const ladderAbove = (current: number) => {
    if (current < 10) return Math.floor(current) + 1;
    let decade = 10 ** Math.floor(Math.log10(current));
    if (decade > current) decade /= 10;
    else if (decade * 10 <= current) decade *= 10;
    const unit = decade / 10;
    return (LADDER.find((tenths) => tenths * unit > current) ?? 100) * unit;
};

/** The next valid bid above `current` under the sale's increment rules (the house chart where no rule covers it). */
const stepAbove = (current: number, rules: IncrementRule[]) => {
    const rule = rules.find(
        (r) =>
            (r.rangeMin === null || current >= Number(r.rangeMin)) && (r.rangeMax === null || current < Number(r.rangeMax))
    );
    if (!rule) return ladderAbove(current);
    const increment = rule.valueType === "PERCENTAGE" ? Math.ceil((current * Number(rule.value)) / 100) : Number(rule.value);
    return current + increment;
};

/** a fine increment over a wide range could run to thousands of steps */
const MAX_STEPS = 500;

/** Every valid bid from `from` up to `upTo`, following the increment rules — always at least `from`. */
export const bidSteps = (from: number, upTo: number, rules: IncrementRule[] = []) => {
    const steps = [from];
    let amount = from;
    while (steps.length < MAX_STEPS) {
        const next = stepAbove(amount, rules);
        if (!(next > amount) || next > upTo) break;
        steps.push(next);
        amount = next;
    }
    return steps;
};

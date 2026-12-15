/** The four roles a person can have in a circle (R-004 D4). Names say nothing about any setting. */
export const CIRCLE_ROLES = ['owner', 'manager', 'member', 'observer'] as const;
export type CircleRole = (typeof CIRCLE_ROLES)[number];

export const isCircleRole = (value: unknown): value is CircleRole => typeof value === 'string' && (CIRCLE_ROLES as readonly string[]).includes(value);

export const CIRCLE_NAME_MAX = 80;
/** A join link's label: the creator's note to themselves (R-023). */
export const JOIN_LABEL_MAX = 80;
export const CIRCLE_DESCRIPTION_MAX = 500;

/**
 * Who sees what in a circle's brain (R-030 D6): `individual`, where a member sees what is for everyone and their own entries only,
 * or `shared`, where every member sees everything.
 */
export const CIRCLE_VISIBILITIES = ['individual', 'shared'] as const;
export type CircleVisibility = (typeof CIRCLE_VISIBILITIES)[number];

export const isCircleVisibility = (value: unknown): value is CircleVisibility => typeof value === 'string' && (CIRCLE_VISIBILITIES as readonly string[]).includes(value);

/** A circle as the rest of the system sees it. */
export interface Circle {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly visibility: CircleVisibility;
  /** Milliseconds since 1970. */
  readonly createdAt: number;
  readonly updatedAt: number;
}

/**
 * A document's display unit, as Modeler names it (its UnitSystem): the
 * scale bar labels in it, and the grid steps feet's imperial ladder or the
 * metric one.
 */
export type DisplayUnits = 'meters' | 'feet' | 'millimeters';

/** The ground ladder a display unit steps through. */
export const ladderUnits = (units: DisplayUnits): 'metric' | 'imperial' => (units === 'feet' ? 'imperial' : 'metric');

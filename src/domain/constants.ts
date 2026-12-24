/** Closed vocabularies taken from the official dataset. */

export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;
export type Allergen = (typeof ALLERGENS)[number];

/** Dish veg_type values in the dataset. */
export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

/** User diet values, strictest first: each diet allows a subset of the next. Not part of the dataset itself. */
export const DIETS = ["jain", "veg", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

/** The dataset README says spice 1 to 5, but the data contains 0. Accept 0 to 5. */
export const SPICE_MIN = 0;
export const SPICE_MAX = 5;

export const CART_QUANTITY_MIN = 1;
export const CART_QUANTITY_MAX = 20;

/** Cities present in the dataset. */
export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
export type City = (typeof CITIES)[number];

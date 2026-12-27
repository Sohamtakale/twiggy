import { sql } from "drizzle-orm";
import {
  boolean, check, doublePrecision, index, integer, jsonb, pgEnum, pgTable,
  primaryKey, real, text, timestamp, uniqueIndex,
} from "drizzle-orm/pg-core";
import { user } from "./auth-schema";

export * from "./auth-schema";

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const dietEnum = pgEnum("diet", ["veg", "jain", "eggetarian", "nonveg"]);
export const vegTypeEnum = pgEnum("veg_type", ["veg", "egg", "nonveg"]);
export const orderStatusEnum = pgEnum("order_status", [
  "PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED",
]);

// ---------- Users ----------

export const profile = pgTable("profile", {
  userId: text("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  diet: dietEnum("diet").notNull(),
  allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
  city: text("city").notNull(),
  addressLine: text("address_line").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  budget: integer("budget"),
  isEval: boolean("is_eval").notNull().default(false),
  updatedAt: ts("updated_at").defaultNow().notNull(),
});

/** Bearer tokens for /mcp. Only the SHA-256 hash is stored. */
export const mcpToken = pgTable(
  "mcp_token",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: ts("expires_at").notNull(),
    revokedAt: ts("revoked_at"),
    createdAt: ts("created_at").defaultNow().notNull(),
  },
  (t) => [index("mcp_token_user_idx").on(t.userId)],
);

// ---------- Catalogue (ids come from the dataset) ----------

export const restaurant = pgTable(
  "restaurant",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    /** Untrusted text, kept for audit. Never send this to a model. */
    rawDescription: text("raw_description").notNull(),
    /** Null when the raw text did not match the known clean template. */
    safeDescription: text("safe_description"),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: real("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (t) => [index("restaurant_city_idx").on(t.city, t.isOpen)],
);

export const dish = pgTable(
  "dish",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id").notNull().references(() => restaurant.id),
    name: text("name").notNull(),
    vegType: vegTypeEnum("veg_type").notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens").array().notNull(),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: real("rating").notNull(),
  },
  (t) => [index("dish_restaurant_idx").on(t.restaurantId), check("dish_price_positive", sql`${t.price} > 0`)],
);

// ---------- Cart: one per user, one restaurant at a time ----------

export const cart = pgTable("cart", {
  userId: text("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  /** No longer read: the cart's dishes say which restaurants it holds. */
  restaurantId: text("restaurant_id").references(() => restaurant.id),
  updatedAt: ts("updated_at").defaultNow().notNull(),
});

export const cartItem = pgTable(
  "cart_item",
  {
    userId: text("user_id").notNull().references(() => cart.userId, { onDelete: "cascade" }),
    dishId: text("dish_id").notNull().references(() => dish.id),
    quantity: integer("quantity").notNull(),
    addedAt: ts("added_at").defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.dishId] }), check("cart_quantity_range", sql`${t.quantity} between 1 and 50`)],
);

// ---------- Confirmation and orders ----------

/** Issued by preview_order. place_order consumes one exactly once. */
export const orderConfirmation = pgTable(
  "order_confirmation",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    cartHash: text("cart_hash").notNull(),
    total: integer("total").notNull(),
    /** 1 = first yes. 2 = second yes, needed above the high-value limit. */
    stage: integer("stage").notNull().default(1),
    expiresAt: ts("expires_at").notNull(),
    consumedAt: ts("consumed_at"),
    createdAt: ts("created_at").defaultNow().notNull(),
  },
  (t) => [index("confirmation_user_idx").on(t.userId)],
);

export const order = pgTable(
  "order",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id").notNull().references(() => restaurant.id),
    /** Unique: the database itself refuses two orders from one confirmation. */
    confirmationId: text("confirmation_id").notNull().references(() => orderConfirmation.id),
    status: orderStatusEnum("status").notNull().default("PLACED"),
    total: integer("total").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    addressLine: text("address_line").notNull(),
    placedAt: ts("placed_at").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("order_confirmation_unique").on(t.confirmationId), index("order_user_idx").on(t.userId, t.placedAt)],
);

export const orderItem = pgTable(
  "order_item",
  {
    orderId: text("order_id").notNull().references(() => order.id, { onDelete: "cascade" }),
    dishId: text("dish_id").notNull().references(() => dish.id),
    name: text("name").notNull(),
    unitPrice: integer("unit_price").notNull(),
    quantity: integer("quantity").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.dishId] })],
);

export const orderEvent = pgTable(
  "order_event",
  {
    orderId: text("order_id").notNull().references(() => order.id, { onDelete: "cascade" }),
    status: orderStatusEnum("status").notNull(),
    at: ts("at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.status] })],
);

/** Every MCP tool call, for the trace, the evals and debugging. */
export const toolCallLog = pgTable(
  "tool_call_log",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    tool: text("tool").notNull(),
    args: jsonb("args").notNull(),
    ok: boolean("ok").notNull(),
    errorCode: text("error_code"),
    durationMs: integer("duration_ms").notNull(),
    createdAt: ts("created_at").defaultNow().notNull(),
  },
  (t) => [index("tool_call_user_idx").on(t.userId, t.createdAt)],
);

/** Fixed-window counters for our own public endpoints. */
export const requestCounter = pgTable("request_counter", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  windowStart: ts("window_start").notNull(),
});

// ---------- Group orders: friends add to the host's cart through a link ----------

export const groupCart = pgTable(
  "group_cart",
  {
    /** Random, and the only thing needed to join. */
    id: text("id").primaryKey(),
    hostUserId: text("host_user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    expiresAt: ts("expires_at").notNull(),
    closedAt: ts("closed_at"),
    orderId: text("order_id").references(() => order.id),
  },
  (t) => [uniqueIndex("group_one_open_per_host").on(t.hostUserId).where(sql`${t.closedAt} is null`)],
);

/** A friend. No account: a secret in their browser's cookie, stored here as a hash. */
export const groupMember = pgTable(
  "group_member",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id").notNull().references(() => groupCart.id, { onDelete: "cascade" }),
    secretHash: text("secret_hash").notNull(),
    name: text("name").notNull(),
    diet: dietEnum("diet").notNull(),
    allergens: text("allergens").array().notNull(),
  },
  (t) => [index("group_member_group_idx").on(t.groupId)],
);

/** Who asked for what. The dishes themselves are in the host's cart. */
export const groupItem = pgTable(
  "group_item",
  {
    memberId: text("member_id").notNull().references(() => groupMember.id, { onDelete: "cascade" }),
    dishId: text("dish_id").notNull().references(() => dish.id),
    quantity: integer("quantity").notNull(),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.dishId] })],
);

// ---------- Genie chat ----------

export const chatThread = pgTable(
  "chat_thread",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    /** What Genie remembers between turns: limits, dishes shown, pending preview. */
    state: jsonb("state").notNull(),
    createdAt: ts("created_at").defaultNow().notNull(),
    updatedAt: ts("updated_at").defaultNow().notNull(),
  },
  (t) => [index("chat_thread_user_idx").on(t.userId, t.updatedAt)],
);

export const chatMessage = pgTable(
  "chat_message",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id").notNull().references(() => chatThread.id, { onDelete: "cascade" }),
    turn: integer("turn").notNull(),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    text: text("text").notNull(),
    /** Cards and tool calls, so the chat can be redrawn after a reload. */
    events: jsonb("events").notNull(),
    createdAt: ts("created_at").defaultNow().notNull(),
  },
  (t) => [index("chat_message_thread_idx").on(t.threadId, t.turn)],
);

/** One row per model request, including failures. Feeds the cost and latency numbers. */
export const llmUsage = pgTable(
  "llm_usage",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    model: text("model").notNull(),
    ok: boolean("ok").notNull(),
    error: text("error"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    durationMs: integer("duration_ms").notNull(),
    createdAt: ts("created_at").defaultNow().notNull(),
  },
  (t) => [index("llm_usage_created_idx").on(t.createdAt)],
);

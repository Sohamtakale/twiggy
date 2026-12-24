CREATE TABLE "group_cart" (
	"id" text PRIMARY KEY NOT NULL,
	"host_user_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	"order_id" text
);
--> statement-breakpoint
CREATE TABLE "group_item" (
	"member_id" text NOT NULL,
	"dish_id" text NOT NULL,
	"quantity" integer NOT NULL,
	CONSTRAINT "group_item_member_id_dish_id_pk" PRIMARY KEY("member_id","dish_id")
);
--> statement-breakpoint
CREATE TABLE "group_member" (
	"id" text PRIMARY KEY NOT NULL,
	"group_id" text NOT NULL,
	"secret_hash" text NOT NULL,
	"name" text NOT NULL,
	"diet" "diet" NOT NULL,
	"allergens" text[] NOT NULL
);
--> statement-breakpoint
ALTER TABLE "group_cart" ADD CONSTRAINT "group_cart_host_user_id_user_id_fk" FOREIGN KEY ("host_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_cart" ADD CONSTRAINT "group_cart_order_id_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."order"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_item" ADD CONSTRAINT "group_item_member_id_group_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."group_member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_item" ADD CONSTRAINT "group_item_dish_id_dish_id_fk" FOREIGN KEY ("dish_id") REFERENCES "public"."dish"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_member" ADD CONSTRAINT "group_member_group_id_group_cart_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."group_cart"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "group_one_open_per_host" ON "group_cart" USING btree ("host_user_id") WHERE "group_cart"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "group_member_group_idx" ON "group_member" USING btree ("group_id");
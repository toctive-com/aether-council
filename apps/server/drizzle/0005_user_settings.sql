CREATE TABLE "user_settings" (
	"user_id" text PRIMARY KEY NOT NULL,
	"openrouter_key_sealed" text,
	"openrouter_key_last4" text,
	"openrouter_key_saved_at" timestamp with time zone,
	"default_member_model" text,
	"default_sub_agent_model" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
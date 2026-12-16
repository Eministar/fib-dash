-- CreateTable
CREATE TABLE `bot_config` (
    `key` VARCHAR(120) NOT NULL,
    `value` TEXT NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_welcome_settings` (
    `guild_id` VARCHAR(32) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `channel_id` VARCHAR(32) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`guild_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_welcome_events` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `guild_id` VARCHAR(32) NOT NULL,
    `user_id` VARCHAR(32) NOT NULL,
    `user_tag` VARCHAR(128) NOT NULL,
    `account_created_at` DATETIME(3) NOT NULL,
    `member_count` INTEGER NOT NULL,
    `sent_channel_id` VARCHAR(32) NOT NULL,
    `sent_message_id` VARCHAR(32) NULL,
    `created_at` DATETIME(3) NOT NULL,

    INDEX `bot_welcome_events_guild_id_user_id_idx`(`guild_id`, `user_id`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_admin_log_settings` (
    `guild_id` VARCHAR(32) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `log_channel_id` VARCHAR(32) NULL,
    `general_thread_id` VARCHAR(32) NULL,
    `role_thread_id` VARCHAR(32) NULL,
    `member_thread_id` VARCHAR(32) NULL,
    `channel_thread_id` VARCHAR(32) NULL,
    `message_thread_id` VARCHAR(32) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`guild_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_ticket_settings` (
    `guild_id` VARCHAR(32) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `panel_channel_id` VARCHAR(32) NULL,
    `panel_message_id` VARCHAR(32) NULL,
    `panel_title` TEXT NOT NULL,
    `panel_description` TEXT NOT NULL,
    `ticket_parent_channel_id` VARCHAR(32) NULL,
    `closed_ticket_parent_channel_id` VARCHAR(32) NULL,
    `log_channel_id` VARCHAR(32) NULL,
    `transcript_channel_id` VARCHAR(32) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`guild_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_application_settings` (
    `guild_id` VARCHAR(32) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `panel_channel_id` VARCHAR(32) NULL,
    `panel_message_id` VARCHAR(32) NULL,
    `panel_title` TEXT NOT NULL,
    `panel_description` TEXT NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`guild_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_application_units` (
    `guild_id` VARCHAR(32) NOT NULL,
    `unit_key` VARCHAR(64) NOT NULL,
    `name` TEXT NOT NULL,
    `description` TEXT NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `status` VARCHAR(32) NULL,
    `display_category` TEXT NULL,
    `display_position` INTEGER NOT NULL DEFAULT 100,
    `manager_role_ids` TEXT NULL,
    `manager_user_ids` TEXT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`guild_id`, `unit_key`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_ghost_ping_settings` (
    `guild_id` VARCHAR(32) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `log_channel_id` VARCHAR(32) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`guild_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_auto_ban_settings` (
    `guild_id` VARCHAR(32) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `channel_id` VARCHAR(32) NULL,
    `panel_message_id` VARCHAR(32) NULL,
    `ban_count` INTEGER NOT NULL DEFAULT 0,
    `bypass_role_ids` TEXT NULL,
    `bypass_user_ids` TEXT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`guild_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_automod_settings` (
    `guild_id` VARCHAR(32) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `log_channel_id` VARCHAR(32) NULL,
    `slur_enabled` BOOLEAN NOT NULL DEFAULT true,
    `slur_timeout_minutes` INTEGER NOT NULL DEFAULT 20160,
    `insult_enabled` BOOLEAN NOT NULL DEFAULT true,
    `insult_timeout_minutes` INTEGER NOT NULL DEFAULT 60,
    `custom_words` TEXT NULL,
    `custom_timeout_minutes` INTEGER NOT NULL DEFAULT 1440,
    `whitelist_words` TEXT NULL,
    `spam_enabled` BOOLEAN NOT NULL DEFAULT true,
    `spam_message_limit` INTEGER NOT NULL DEFAULT 6,
    `spam_window_seconds` INTEGER NOT NULL DEFAULT 8,
    `spam_timeout_minutes` INTEGER NOT NULL DEFAULT 10,
    `duplicate_enabled` BOOLEAN NOT NULL DEFAULT true,
    `duplicate_limit` INTEGER NOT NULL DEFAULT 4,
    `duplicate_timeout_minutes` INTEGER NOT NULL DEFAULT 15,
    `mention_enabled` BOOLEAN NOT NULL DEFAULT true,
    `mention_limit` INTEGER NOT NULL DEFAULT 6,
    `mention_timeout_minutes` INTEGER NOT NULL DEFAULT 30,
    `invite_enabled` BOOLEAN NOT NULL DEFAULT true,
    `invite_timeout_minutes` INTEGER NOT NULL DEFAULT 0,
    `exempt_role_ids` TEXT NULL,
    `exempt_channel_ids` TEXT NULL,
    `violation_count` INTEGER NOT NULL DEFAULT 0,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`guild_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_join_role_settings` (
    `guild_id` VARCHAR(32) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `role_ids` TEXT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`guild_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_sticky_settings` (
    `guild_id` VARCHAR(32) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `channel_id` VARCHAR(32) NULL,
    `message_id` VARCHAR(32) NULL,
    `template_text` TEXT NOT NULL,
    `approver_role_ids` TEXT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`guild_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_agency_access_settings` (
    `guild_id` VARCHAR(32) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `panel_channel_id` VARCHAR(32) NULL,
    `panel_message_id` VARCHAR(32) NULL,
    `review_channel_id` VARCHAR(32) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`guild_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_agency_access_requests` (
    `id` VARCHAR(36) NOT NULL,
    `guild_id` VARCHAR(32) NOT NULL,
    `user_id` VARCHAR(32) NOT NULL,
    `pending_key` VARCHAR(64) NULL,
    `request_type` VARCHAR(16) NOT NULL,
    `status` VARCHAR(16) NOT NULL,
    `authority` VARCHAR(8) NOT NULL,
    `first_name` VARCHAR(64) NOT NULL,
    `last_name` VARCHAR(64) NOT NULL,
    `rank_name` VARCHAR(64) NOT NULL DEFAULT '',
    `service_number` VARCHAR(32) NOT NULL DEFAULT '',
    `reviewer_id` VARCHAR(32) NULL,
    `accepted_terms` BOOLEAN NOT NULL DEFAULT false,
    `review_channel_id` VARCHAR(32) NULL,
    `review_message_id` VARCHAR(32) NULL,
    `created_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bot_agency_access_requests_guild_id_user_id_status_idx`(`guild_id`, `user_id`, `status`),
    UNIQUE INDEX `bot_agency_access_requests_pending_key_key`(`pending_key`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_agency_access_members` (
    `guild_id` VARCHAR(32) NOT NULL,
    `user_id` VARCHAR(32) NOT NULL,
    `authority` VARCHAR(8) NOT NULL,
    `first_name` VARCHAR(64) NOT NULL,
    `last_name` VARCHAR(64) NOT NULL,
    `rank_name` VARCHAR(64) NOT NULL DEFAULT '',
    `service_number` VARCHAR(32) NOT NULL DEFAULT '',
    `active` BOOLEAN NOT NULL DEFAULT true,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bot_agency_access_members_guild_id_authority_active_idx`(`guild_id`, `authority`, `active`),
    PRIMARY KEY (`guild_id`, `user_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_feedback_settings` (
    `guild_id` VARCHAR(32) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `channel_id` VARCHAR(32) NULL,
    `message_id` VARCHAR(32) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`guild_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_ticket_category_settings` (
    `guild_id` VARCHAR(32) NOT NULL,
    `category_key` VARCHAR(64) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `viewer_role_ids` TEXT NULL,
    `viewer_user_ids` TEXT NULL,
    `parent_channel_id` VARCHAR(32) NULL,
    `auto_snippet_key` VARCHAR(64) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`guild_id`, `category_key`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_ticket_channels` (
    `channel_id` VARCHAR(32) NOT NULL,
    `guild_id` VARCHAR(32) NOT NULL,
    `owner_id` VARCHAR(32) NOT NULL,
    `category_key` VARCHAR(64) NOT NULL,
    `subject` TEXT NOT NULL,
    `status` VARCHAR(16) NOT NULL,
    `created_at` DATETIME(3) NOT NULL,
    `closed_at` DATETIME(3) NULL,
    `closed_by_id` VARCHAR(32) NULL,
    `close_reason` TEXT NULL,
    `first_response_at` DATETIME(3) NULL,
    `claimed_by_id` VARCHAR(32) NOT NULL DEFAULT '',
    `claim_suffix` VARCHAR(100) NOT NULL DEFAULT '',

    INDEX `bot_ticket_channels_guild_id_owner_id_category_key_status_idx`(`guild_id`, `owner_id`, `category_key`, `status`),
    PRIMARY KEY (`channel_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_ticket_participants` (
    `guild_id` VARCHAR(32) NOT NULL,
    `channel_id` VARCHAR(32) NOT NULL,
    `user_id` VARCHAR(32) NOT NULL,
    `added_by_id` VARCHAR(32) NOT NULL,
    `created_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`channel_id`, `user_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_ticket_snippets` (
    `guild_id` VARCHAR(32) NOT NULL,
    `snippet_key` VARCHAR(64) NOT NULL,
    `title` TEXT NOT NULL,
    `body` TEXT NOT NULL,
    `category_key` VARCHAR(64) NULL,
    `created_by_id` VARCHAR(32) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`guild_id`, `snippet_key`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_member_lists` (
    `guild_id` VARCHAR(32) NOT NULL,
    `list_key` VARCHAR(64) NOT NULL,
    `title` TEXT NOT NULL,
    `channel_id` VARCHAR(32) NULL,
    `message_id` VARCHAR(32) NULL,
    `role_ids` TEXT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`guild_id`, `list_key`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_polls` (
    `poll_id` VARCHAR(64) NOT NULL,
    `guild_id` VARCHAR(32) NOT NULL,
    `channel_id` VARCHAR(32) NOT NULL,
    `message_id` VARCHAR(32) NULL,
    `question` TEXT NOT NULL,
    `creator_id` VARCHAR(32) NOT NULL,
    `allowed_role_ids` TEXT NULL,
    `anonymous` BOOLEAN NOT NULL DEFAULT false,
    `multi_choice` BOOLEAN NOT NULL DEFAULT false,
    `status` VARCHAR(16) NOT NULL,
    `created_at` DATETIME(3) NOT NULL,
    `closes_at` DATETIME(3) NOT NULL,
    `closed_at` DATETIME(3) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bot_polls_guild_id_status_idx`(`guild_id`, `status`),
    PRIMARY KEY (`poll_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_poll_options` (
    `poll_id` VARCHAR(64) NOT NULL,
    `option_index` INTEGER NOT NULL,
    `label` TEXT NOT NULL,

    PRIMARY KEY (`poll_id`, `option_index`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_poll_votes` (
    `poll_id` VARCHAR(64) NOT NULL,
    `user_id` VARCHAR(32) NOT NULL,
    `option_index` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`poll_id`, `user_id`, `option_index`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_faq_entries` (
    `guild_id` VARCHAR(32) NOT NULL,
    `faq_key` VARCHAR(64) NOT NULL,
    `title` TEXT NOT NULL,
    `keywords` TEXT NOT NULL,
    `answer` TEXT NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `created_by_id` VARCHAR(32) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`guild_id`, `faq_key`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_giveaways` (
    `giveaway_id` VARCHAR(64) NOT NULL,
    `guild_id` VARCHAR(32) NOT NULL,
    `channel_id` VARCHAR(32) NOT NULL,
    `message_id` VARCHAR(32) NULL,
    `prize` TEXT NOT NULL,
    `host_id` VARCHAR(32) NOT NULL,
    `winner_count` INTEGER NOT NULL DEFAULT 1,
    `required_role_ids` TEXT NULL,
    `status` VARCHAR(16) NOT NULL,
    `created_at` DATETIME(3) NOT NULL,
    `ends_at` DATETIME(3) NOT NULL,
    `ended_at` DATETIME(3) NULL,
    `winner_ids` TEXT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bot_giveaways_guild_id_status_idx`(`guild_id`, `status`),
    PRIMARY KEY (`giveaway_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_giveaway_entries` (
    `giveaway_id` VARCHAR(64) NOT NULL,
    `user_id` VARCHAR(32) NOT NULL,
    `created_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`giveaway_id`, `user_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_activity_checks` (
    `check_id` VARCHAR(64) NOT NULL,
    `guild_id` VARCHAR(32) NOT NULL,
    `channel_id` VARCHAR(32) NOT NULL,
    `message_id` VARCHAR(32) NULL,
    `title` TEXT NOT NULL,
    `role_id` VARCHAR(32) NOT NULL,
    `started_by_id` VARCHAR(32) NOT NULL,
    `status` VARCHAR(16) NOT NULL,
    `created_at` DATETIME(3) NOT NULL,
    `ends_at` DATETIME(3) NOT NULL,
    `ended_at` DATETIME(3) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `bot_activity_checks_guild_id_status_idx`(`guild_id`, `status`),
    PRIMARY KEY (`check_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_activity_check_entries` (
    `check_id` VARCHAR(64) NOT NULL,
    `user_id` VARCHAR(32) NOT NULL,
    `created_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`check_id`, `user_id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_law_books` (
    `guild_id` VARCHAR(32) NOT NULL,
    `book_key` VARCHAR(64) NOT NULL,
    `name` TEXT NOT NULL,
    `beschreibung` TEXT NOT NULL,
    `farbe` INTEGER NOT NULL DEFAULT 0,
    `position` INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (`guild_id`, `book_key`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_law_paragraphs` (
    `guild_id` VARCHAR(32) NOT NULL,
    `book_key` VARCHAR(64) NOT NULL,
    `nummer` VARCHAR(64) NOT NULL,
    `name` TEXT NOT NULL,
    `text` TEXT NOT NULL,
    `haft_monate` INTEGER NOT NULL DEFAULT 0,
    `geldstrafe` INTEGER NOT NULL DEFAULT 0,
    `punkte` INTEGER NOT NULL DEFAULT 0,
    `position` INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (`guild_id`, `book_key`, `nummer`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

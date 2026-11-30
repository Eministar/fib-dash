/** CSS des Ticket-Transkripts – unverändert aus dem Java-Bot übernommen. */
export const TRANSCRIPT_STYLE = `
:root {
    color-scheme: dark;
    --app-bg: #313338;
    --sidebar-bg: #2b2d31;
    --sidebar-dark: #1e1f22;
    --message-hover: #2e3035;
    --text: #dbdee1;
    --muted: #949ba4;
    --muted-strong: #b5bac1;
    --line: #3f4147;
    --brand: #5865f2;
    --green: #23a55a;
    --red: #f23f43;
    --mention-bg: rgba(88, 101, 242, 0.18);
}

* {
    box-sizing: border-box;
}

body {
    margin: 0;
    background: var(--app-bg);
    color: var(--text);
    font-family: "gg sans", "Noto Sans", "Segoe UI", Arial, sans-serif;
    font-size: 16px;
    line-height: 1.42;
}

a {
    color: #00a8fc;
    text-decoration: none;
}

a:hover {
    text-decoration: underline;
}

.app {
    display: grid;
    grid-template-columns: 300px minmax(0, 1fr);
    min-height: 100vh;
}

.sidebar {
    background: var(--sidebar-bg);
    border-right: 1px solid var(--sidebar-dark);
    padding: 16px 14px;
    position: sticky;
    top: 0;
    height: 100vh;
    overflow: auto;
}

.server {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 48px;
    padding: 4px 2px 14px;
    border-bottom: 1px solid var(--line);
}

.server-icon {
    width: 40px;
    height: 40px;
    border-radius: 12px;
    background: var(--brand);
    display: grid;
    place-items: center;
    color: #fff;
    font-weight: 800;
    overflow: hidden;
}

.server-icon img {
    width: 100%;
    height: 100%;
    object-fit: cover;
}

.server-name {
    min-width: 0;
    font-weight: 700;
    color: #f2f3f5;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.server-subtitle,
.meta-label,
.timestamp,
.jump {
    color: var(--muted);
    font-size: 12px;
}

.channel-group {
    margin-top: 18px;
}

.channel-group-title {
    color: var(--muted);
    font-size: 12px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: .02em;
    margin: 0 0 8px;
}

.channel {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 34px;
    padding: 6px 8px;
    border-radius: 6px;
    color: var(--muted-strong);
    background: rgba(255, 255, 255, .06);
    font-weight: 600;
}

.channel::before {
    content: "#";
    color: var(--muted);
    font-size: 20px;
    font-weight: 500;
}

.meta {
    margin-top: 18px;
    display: grid;
    gap: 12px;
}

.meta-item {
    padding: 10px;
    border-radius: 8px;
    background: rgba(30, 31, 34, .52);
}

.meta-label {
    display: block;
    margin-bottom: 3px;
    text-transform: uppercase;
    font-weight: 700;
}

.meta-value {
    color: #f2f3f5;
    overflow-wrap: anywhere;
}

.status-open {
    color: var(--green);
}

.status-closed {
    color: var(--red);
}

.chat {
    min-width: 0;
    background: var(--app-bg);
}

.chat-header {
    position: sticky;
    top: 0;
    z-index: 5;
    height: 56px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 22px;
    background: rgba(49, 51, 56, .96);
    border-bottom: 1px solid var(--line);
    box-shadow: 0 1px 0 rgba(0, 0, 0, .2);
}

.chat-header .hash {
    color: var(--muted);
    font-size: 26px;
}

.chat-title {
    color: #f2f3f5;
    font-weight: 700;
}

.chat-topic {
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.notice {
    margin: 18px 24px 0;
    padding: 10px 12px;
    border-radius: 8px;
    background: rgba(242, 63, 67, .15);
    border: 1px solid rgba(242, 63, 67, .28);
    color: #ffb7b9;
}

.messages {
    padding: 18px 0 32px;
}

.message {
    display: grid;
    grid-template-columns: 40px minmax(0, 1fr);
    gap: 16px;
    padding: 4px 24px;
}

.message:hover {
    background: var(--message-hover);
}

.avatar {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    margin-top: 2px;
    background: var(--sidebar-dark);
    object-fit: cover;
}

.message-head {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-height: 22px;
}

.author {
    color: #f2f3f5;
    font-weight: 600;
}

.bot-tag {
    display: inline-flex;
    align-items: center;
    height: 15px;
    padding: 0 4px;
    border-radius: 3px;
    background: var(--brand);
    color: #fff;
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
}

.content {
    color: var(--text);
    overflow-wrap: anywhere;
}

.content p,
.component-text p {
    margin: 0;
}

.content p + p,
.component-text p + p {
    margin-top: 6px;
}

.content h3,
.content h4,
.content h5,
.component-text h3,
.component-text h4,
.component-text h5 {
    margin: 8px 0 4px;
    color: #f2f3f5;
    line-height: 1.25;
}

.content h3,
.component-text h3 {
    font-size: 19px;
}

.content h4,
.component-text h4 {
    font-size: 17px;
}

.content h5,
.component-text h5 {
    font-size: 15px;
}

.content ul,
.content ol,
.component-text ul,
.component-text ol {
    margin: 4px 0;
    padding-left: 22px;
}

.content blockquote,
.component-text blockquote {
    margin: 4px 0;
    padding: 2px 0 2px 12px;
    border-left: 4px solid var(--line);
    color: var(--muted-strong);
}

.content code,
.component-text code,
.embed code {
    padding: 1px 4px;
    border-radius: 4px;
    background: #1e1f22;
    font-family: Consolas, "Courier New", monospace;
    font-size: 13px;
}

.content pre.code-block,
.component-text pre.code-block,
.embed pre.code-block {
    margin: 6px 0;
    padding: 9px 11px;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: #1e1f22;
    overflow-x: auto;
}

.content pre.code-block code,
.component-text pre.code-block code,
.embed pre.code-block code {
    padding: 0;
    background: none;
    white-space: pre;
}

.spoiler {
    padding: 0 3px;
    border-radius: 3px;
    background: rgba(30, 31, 34, .85);
    box-shadow: inset 0 0 0 1px var(--line);
}

.mention {
    display: inline-flex;
    align-items: center;
    min-height: 20px;
    padding: 0 3px;
    border-radius: 3px;
    background: var(--mention-bg);
    color: #c9cdfb;
    font-weight: 600;
}

.custom-emoji,
.reaction-emoji {
    width: 22px;
    height: 22px;
    object-fit: contain;
    vertical-align: -5px;
}

.empty {
    color: var(--muted);
    font-style: italic;
}

.attachments,
.embeds,
.stickers,
.reactions {
    display: grid;
    gap: 8px;
    margin-top: 8px;
    max-width: 720px;
}

.attachment,
.sticker,
.reaction {
    display: inline-flex;
    width: fit-content;
    max-width: 100%;
    align-items: center;
    gap: 8px;
    padding: 9px 10px;
    border-radius: 8px;
    background: #2b2d31;
    border: 1px solid var(--line);
}

.attachment-meta {
    color: var(--muted);
    font-size: 12px;
}

.image-preview {
    display: block;
    width: fit-content;
    max-width: min(520px, 100%);
    border-radius: 8px;
    overflow: hidden;
    border: 1px solid var(--line);
    background: #2b2d31;
}

.image-preview img,
.embed-image,
.sticker-image {
    display: block;
    max-width: min(520px, 100%);
    max-height: 360px;
    object-fit: contain;
}

.video-preview {
    display: block;
    width: min(520px, 100%);
    max-height: 360px;
    border-radius: 8px;
    background: #111214;
    border: 1px solid var(--line);
}

.sticker {
    flex-direction: column;
    align-items: flex-start;
}

.sticker-image {
    width: 160px;
    max-height: 160px;
}

.embed {
    max-width: 620px;
    padding: 10px 12px;
    border-left: 4px solid var(--brand);
    border-radius: 4px;
    background: #2b2d31;
}

.embed-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 10px;
}

.embed-thumbnail {
    width: 80px;
    max-height: 80px;
    border-radius: 4px;
    object-fit: cover;
}

.embed-author {
    display: flex;
    align-items: center;
    gap: 6px;
    color: #f2f3f5;
    font-size: 13px;
    font-weight: 600;
    margin-bottom: 6px;
}

.embed-author img,
.embed-footer img {
    width: 20px;
    height: 20px;
    border-radius: 50%;
    object-fit: cover;
}

.embed-title {
    color: #f2f3f5;
    font-weight: 700;
    margin-bottom: 4px;
}

.embed-description,
.embed-field-value {
    color: var(--text);
    overflow-wrap: anywhere;
}

.embed-description p,
.embed-field-value p {
    margin: 0;
}

.embed-description p + p,
.embed-field-value p + p {
    margin-top: 6px;
}

.embed-fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 8px 12px;
    margin-top: 8px;
}

.embed-field-full {
    grid-column: 1 / -1;
}

.embed-field-name {
    color: #f2f3f5;
    font-size: 13px;
    font-weight: 700;
}

.embed-provider,
.embed-footer {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--muted);
    font-size: 12px;
    margin-top: 8px;
}

.components {
    display: grid;
    gap: 8px;
    margin-top: 8px;
    max-width: 720px;
}

.component-container {
    padding: 12px 14px;
    border: 1px solid var(--line);
    border-left: 4px solid var(--brand);
    border-radius: 8px;
    background: #2b2d31;
    display: grid;
    gap: 8px;
}

.component-text {
    color: var(--text);
    overflow-wrap: anywhere;
}

.component-section {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    gap: 12px;
}

.component-thumbnail {
    width: 76px;
    max-height: 76px;
    border-radius: 6px;
    object-fit: cover;
}

.component-separator {
    height: 1px;
    margin: 2px 0;
    border: 0;
    background: var(--line);
}

.component-space {
    height: 8px;
}

.component-gallery {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}

.component-gallery img {
    max-width: min(240px, 100%);
    max-height: 200px;
    border-radius: 6px;
    border: 1px solid var(--line);
    object-fit: cover;
}

.component-file {
    display: inline-flex;
    width: fit-content;
    max-width: 100%;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--line);
    background: #1e1f22;
}

.component-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}

.component-button,
.component-select {
    display: inline-flex;
    align-items: center;
    padding: 5px 12px;
    border-radius: 6px;
    border: 1px solid var(--line);
    background: #3f4147;
    color: var(--muted-strong);
    font-size: 13px;
    font-weight: 600;
}

.component-button.link {
    color: #00a8fc;
}

.component-select {
    width: 100%;
    justify-content: flex-start;
    background: #1e1f22;
    font-weight: 500;
}

.jump {
    display: inline-block;
    margin-top: 7px;
}

.participants {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 2px;
}

.participants li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 8px;
    border-radius: 6px;
    color: var(--muted-strong);
    font-size: 14px;
}

.participants li:nth-child(odd) {
    background: rgba(255, 255, 255, .03);
}

.participant-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.participant-count {
    flex: none;
    min-width: 22px;
    padding: 1px 6px;
    border-radius: 999px;
    background: rgba(88, 101, 242, .22);
    color: #c9cdfb;
    font-size: 11px;
    font-weight: 700;
    text-align: center;
}

.status-pill {
    flex: none;
    margin-left: auto;
    padding: 3px 10px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: .03em;
    border: 1px solid currentColor;
}

.status-pill.status-open {
    background: rgba(35, 165, 90, .14);
}

.status-pill.status-closed {
    background: rgba(242, 63, 67, .14);
}

.day-divider {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 22px 24px 10px;
    color: var(--muted);
    font-size: 12px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: .04em;
}

.day-divider::before,
.day-divider::after {
    content: "";
    flex: 1;
    height: 1px;
    background: var(--line);
}

.message {
    position: relative;
    scroll-margin-top: 64px;
}

.message.grouped {
    padding-top: 1px;
    padding-bottom: 1px;
}

.gutter-time {
    align-self: start;
    color: var(--muted);
    font-size: 11px;
    line-height: 22px;
    text-align: right;
    opacity: 0;
}

.message.grouped:hover .gutter-time {
    opacity: 1;
}

.jump {
    opacity: 0;
    transition: opacity .12s ease;
}

.message:hover .jump,
.message:focus-within .jump {
    opacity: 1;
}

@media print {
    :root {
        color-scheme: light;
    }

    body {
        background: #fff;
        color: #16181c;
        font-size: 11pt;
    }

    a {
        color: #16181c;
    }

    .app {
        display: block;
    }

    .sidebar {
        position: static;
        height: auto;
        background: #fff;
        border: 0;
        border-bottom: 1px solid #d0d3d8;
        padding: 0 0 12px;
    }

    .chat-header {
        position: static;
        background: #fff;
        border-bottom: 1px solid #d0d3d8;
        padding: 8px 0;
    }

    .meta-item,
    .participants li:nth-child(odd),
    .channel {
        background: transparent;
    }

    .meta-value,
    .author,
    .chat-title,
    .server-name,
    .embed-title {
        color: #16181c;
    }

    .message {
        padding-inline: 0;
        break-inside: avoid;
    }

    .message:hover {
        background: transparent;
    }

    .embed,
    .attachment,
    .sticker,
    .reaction,
    .image-preview,
    .component-container,
    .component-file,
    .component-button,
    .component-select {
        background: #f5f6f8;
        border-color: #d0d3d8;
    }

    .component-text,
    .component-button,
    .component-select {
        color: #16181c;
    }

    .content code,
    .content pre.code-block,
    .component-text code,
    .component-text pre.code-block {
        background: #f0f1f4;
        border-color: #d0d3d8;
    }

    .spoiler {
        background: #f0f1f4;
    }

    .gutter-time {
        opacity: 1;
    }

    .jump,
    .video-preview {
        display: none;
    }
}

@media (prefers-reduced-motion: reduce) {
    .jump {
        transition: none;
    }
}

@media (max-width: 760px) {
    .app {
        grid-template-columns: 1fr;
    }

    .sidebar {
        position: static;
        height: auto;
    }

    .chat-header {
        top: 0;
    }

    .message {
        grid-template-columns: 36px minmax(0, 1fr);
        gap: 12px;
        padding-inline: 14px;
    }

    .avatar {
        width: 36px;
        height: 36px;
    }

    .day-divider,
    .notice {
        margin-inline: 14px;
    }

    .chat-topic {
        display: none;
    }

    .component-section {
        grid-template-columns: minmax(0, 1fr);
    }

    .jump,
    .gutter-time {
        opacity: 1;
    }
}
`

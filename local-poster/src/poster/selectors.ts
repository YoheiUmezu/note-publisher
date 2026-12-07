export const SELECTORS = {
  editorVersion: "unverified: requires authenticated Phase 1 DOM review",
  titleInput: 'textarea[placeholder*="タイトル"], [contenteditable="true"][data-placeholder*="タイトル"]',
  bodyEditor: '.ProseMirror[contenteditable="true"], [role="textbox"][contenteditable="true"]',
  imageFileInput: 'input[type="file"][accept*="image"]',
  imageUploadResponse: /(?:upload|image)/iu,
  hashtagInput: 'input[placeholder*="ハッシュタグ"], input[placeholder*="タグ"]',
  draftSaveButton: 'button:has-text("下書き保存")',
  publishDialog: '[role="dialog"]:has-text("公開")',
  publishCancelButton: '[role="dialog"] button:has-text("キャンセル")',
  loginIndicator: 'a[href="/login"]',
  draftUrlPattern: /\/notes\/[^/]+\/edit/u,
} as const;

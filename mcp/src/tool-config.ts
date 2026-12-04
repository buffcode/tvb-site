/** The person a tool works for; the draft branch is `draft/<slug>`. */
export interface Editor {
  name: string;
  email: string;
  slug: string;
}

/** What the tools need to know about their deployment; the same in Node and in a Worker. */
export interface ToolConfig {
  editor: Editor;
  previewUrl: string;
  liveUrl: string;
  uploadUrl: string;
  /** Set when drafts are pushed to a remote whose preview is built online (local backend only). */
  contentRemote?: string;
}

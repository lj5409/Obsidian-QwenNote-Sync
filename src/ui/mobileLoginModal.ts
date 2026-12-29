import { Modal, Notice, Setting, type App, type ButtonComponent } from "obsidian";
import type { ManualLoginSession } from "../auth/authCoordinator";

export type OpenUrlFn = (url: string) => Promise<void>;

/**
 * Touch-friendly sign-in dialog for Obsidian mobile.
 *
 * Flow: open the QwenNote authorization page in the system browser, approve
 * access, then copy the resulting http://127.0.0.1 address (which the phone
 * cannot load; that is expected) and paste it back here.
 */
export class MobileLoginModal extends Modal {
  private readonly session: ManualLoginSession;
  private readonly openUrl: OpenUrlFn;
  private readonly onFinished: (connected: boolean) => void;
  private pastedValue = "";
  private connected = false;
  private busy = false;
  private closed = false;
  private finishedNotified = false;
  private abortController: AbortController | null = null;
  private connectBtn: ButtonComponent | null = null;
  private errorEl: HTMLElement | null = null;

  constructor(
    app: App,
    session: ManualLoginSession,
    openUrl: OpenUrlFn,
    onFinished: (connected: boolean) => void,
  ) {
    super(app);
    this.session = session;
    this.openUrl = openUrl;
    this.onFinished = onFinished;
  }

  onOpen(): void {
    this.setTitle("Connect QwenNote account");
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("qwennote-sync-login");

    const steps = contentEl.createEl("ol", { cls: "qwennote-sync-login-steps" });
    steps.createEl("li", {
      text: "Tap \"open sign-in page\", sign in to QwenNote in your browser and approve read-only access.",
    });
    steps.createEl("li", {
      text: "Your browser then shows an error page such as \"this site can't be reached\" for 127.0.0.1. This is expected.",
    });
    steps.createEl("li", {
      text: "Copy the full address from the browser address bar (it starts with http://127.0.0.1 and contains code= and state=), return to Obsidian, paste it below, and tap \"connect\".",
    });

    new Setting(contentEl)
      .setName("Sign-in page")
      .addButton((btn) =>
        btn
          .setButtonText("Open sign-in page")
          .setCta()
          .onClick(() => {
            void this.openSignInPage();
          }),
      )
      .addButton((btn) =>
        btn.setButtonText("Copy link").onClick(() => {
          void this.copySignInLink();
        }),
      );

    new Setting(contentEl)
      .setName("Browser address")
      .setDesc("Paste the full http://127.0.0.1 address here. It is used once and never stored.")
      .addButton((btn) =>
        btn.setButtonText("Paste").onClick(() => {
          void this.pasteFromClipboard();
        }),
      );

    const textArea = contentEl.createEl("textarea", {
      cls: "qwennote-sync-login-input",
      attr: {
        rows: "4",
        placeholder: "http://127.0.0.1:12345/callback?code=...&state=...",
        autocapitalize: "off",
        autocomplete: "off",
        autocorrect: "off",
        spellcheck: "false",
        "aria-label": "Browser address",
      },
    });
    textArea.addEventListener("input", () => {
      this.pastedValue = textArea.value;
      this.setError(null);
    });

    this.errorEl = contentEl.createDiv({ cls: "qwennote-sync-login-error" });
    this.errorEl.hide();

    new Setting(contentEl)
      .addButton((btn) =>
        btn.setButtonText("Cancel").onClick(() => {
          this.close();
        }),
      )
      .addButton((btn) => {
        this.connectBtn = btn;
        btn
          .setButtonText("Connect")
          .setCta()
          .onClick(() => {
            void this.submit();
          });
      });
  }

  private async openSignInPage(): Promise<void> {
    try {
      await this.openUrl(this.session.authorizationUrl);
    } catch {
      this.setError("Could not open the browser. Tap \"copy link\" and open it in your browser manually.");
    }
  }

  private async copySignInLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.session.authorizationUrl);
      new Notice("Sign-in link copied.");
    } catch {
      this.setError("Clipboard is unavailable. Use \"open sign-in page\" instead.");
    }
  }

  private async pasteFromClipboard(): Promise<void> {
    try {
      const text = await navigator.clipboard.readText();
      const input = this.contentEl.querySelector("textarea");
      if (input) input.value = text;
      this.pastedValue = text;
      this.setError(null);
    } catch {
      this.setError("Clipboard access was denied. Long-press the box and paste manually.");
    }
  }

  async submit(): Promise<void> {
    if (this.busy || this.closed) return;
    this.busy = true;
    this.setError(null);
    this.connectBtn?.setDisabled(true);
    this.connectBtn?.setButtonText("Connecting...");
    const controller = new AbortController();
    this.abortController = controller;
    try {
      await this.session.complete(this.pastedValue, controller.signal);
      if (this.closed) return;
      this.connected = true;
      new Notice("QwenNote account connected.");
      this.close();
    } catch (err) {
      if (this.closed) return;
      const msg = err instanceof Error ? err.message : String(err);
      if (this.session.isFinished()) {
        new Notice(`QwenNote sign-in failed: ${msg}`);
        this.close();
      } else {
        this.setError(msg);
      }
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
      this.busy = false;
      if (!this.closed) {
        this.connectBtn?.setDisabled(false);
        this.connectBtn?.setButtonText("Connect");
      }
    }
  }

  private setError(message: string | null): void {
    if (!this.errorEl) return;
    if (message) {
      this.errorEl.setText(message);
      this.errorEl.show();
    } else {
      this.errorEl.setText("");
      this.errorEl.hide();
    }
  }

  onClose(): void {
    this.closed = true;
    this.abortController?.abort();
    this.abortController = null;
    if (!this.connected) {
      this.session.cancel();
    }
    this.connectBtn = null;
    this.errorEl = null;
    this.contentEl.empty();
    if (!this.finishedNotified) {
      this.finishedNotified = true;
      this.onFinished(this.connected);
    }
  }
}

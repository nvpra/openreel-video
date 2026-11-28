import React, { useEffect, useRef, useState } from "react";
import { createKenzoPairing, type KenzoPairingCredentials } from "../../bridges/kenzo-pairing";
import { startKenzoLiveEditorRuntime } from "../../services/agent/kenzo-live-runtime";

type RuntimeStatus = "idle" | "connecting" | "online" | "offline" | "error";

const DEFAULT_RELAY = "";

export const KenzoPairingPanel: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [relayBaseUrl, setRelayBaseUrl] = useState(DEFAULT_RELAY);
  const [pairing, setPairing] = useState<KenzoPairingCredentials | null>(null);
  const [status, setStatus] = useState<RuntimeStatus>("idle");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const stopRuntime = useRef<(() => void) | null>(null);

  useEffect(() => () => stopRuntime.current?.(), []);

  const disconnect = () => {
    stopRuntime.current?.();
    stopRuntime.current = null;
    setPairing(null);
    setStatus("idle");
    setMessage("Perangkat terputus. Buat pairing baru untuk menyambungkan kembali.");
  };

  const pairDevice = async () => {
    if (!relayBaseUrl.trim()) {
      setMessage("Masukkan alamat relay Kenzo yang sudah dipasang terlebih dahulu.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      stopRuntime.current?.();
      stopRuntime.current = null;
      const credentials = await createKenzoPairing(relayBaseUrl.trim());
      setPairing(credentials);
      setStatus("connecting");
      stopRuntime.current = startKenzoLiveEditorRuntime({
        relayUrl: credentials.websocketUrl,
        deviceId: credentials.deviceId,
        deviceCredential: credentials.deviceCredential,
        confirmDestructiveAction: async (command, tool) =>
          window.confirm(
            "Kenzo meminta izin untuk tindakan permanen.\n\n" +
            "Perintah: " + command.tool + "\n" +
            (tool.description ?? "Tindakan ini dapat menghapus atau menimpa data.") +
            "\n\nLanjutkan?"
          ),
        onStatus: setStatus,
        onCommand: (command, state) => {
          if (state === "executing") setMessage("Menjalankan: " + command.tool);
          if (state === "finished") setMessage("Selesai: " + command.tool);
        },
      });
      setMessage("Pairing dibuat. Simpan kode pengendali untuk menghubungkan ChatGPT.");
    } catch (error) {
      setStatus("error");
      setMessage(error instanceof Error ? error.message : "Pairing gagal.");
    } finally {
      setBusy(false);
    }
  };

  const copyControllerCode = async () => {
    if (!pairing) return;
    const text = JSON.stringify({
      deviceId: pairing.deviceId,
      controllerCredential: pairing.controllerCredential,
      websocketUrl: pairing.websocketUrl,
      mcpUrl: new URL("/v1/mcp/" + pairing.deviceId, relayBaseUrl.trim()).toString(),
    });
    try {
      await navigator.clipboard.writeText(text);
      setMessage("Kode pengendali disalin. Simpan secara rahasia.");
    } catch {
      setMessage("Gagal menyalin otomatis. Salin kode yang tampil secara manual.");
    }
  };

  return (
    <div className="fixed bottom-3 right-3 z-[80] w-[min(360px,calc(100vw-24px))] text-fg">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="ml-auto flex items-center gap-2 rounded-full border border-border bg-bg-1 px-4 py-2 text-xs font-semibold shadow-lg"
        aria-expanded={open}
      >
        <span className={status === "online" ? "text-status-success" : "text-fg-2"}>●</span>
        Kenzo Remote · {status === "online" ? "Terhubung" : "Pairing"}
      </button>
      {open && (
        <section className="mt-2 space-y-3 rounded-xl border border-border bg-bg-1 p-4 shadow-2xl" aria-label="Pairing Kenzo Android">
          <div>
            <h2 className="text-sm font-semibold">Kenzo Remote Pairing</h2>
            <p className="mt-1 text-xs text-fg-2">
              Hubungkan editor ini ke relay agar perangkat pengendali dapat mengirim perintah timeline.
            </p>
          </div>
          <label className="block text-xs">
            Alamat relay HTTPS
            <input
              value={relayBaseUrl}
              onChange={(event) => setRelayBaseUrl(event.target.value)}
              placeholder="https://nama-worker.workers.dev"
              autoCapitalize="none"
              spellCheck={false}
              className="mt-1 h-9 w-full rounded-md border border-border bg-background px-2 text-xs text-fg outline-none focus:ring-2 focus:ring-ring"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void pairDevice()}
              className="flex-1 rounded-md bg-accent px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
            >
              {busy ? "Menghubungkan…" : pairing ? "Buat pairing baru" : "Hubungkan perangkat"}
            </button>
            {pairing && (
              <button type="button" onClick={disconnect} className="rounded-md border border-border px-3 py-2 text-xs">
                Putuskan
              </button>
            )}
          </div>
          {pairing && (
            <div className="space-y-2 rounded-md border border-border bg-background p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-fg-2">Status</span>
                <strong>{status === "online" ? "Online" : status === "connecting" ? "Menghubungkan" : status}</strong>
              </div>
              <div className="text-xs">
                <span className="text-fg-2">Device ID</span>
                <code className="mt-1 block break-all">{pairing.deviceId}</code>
              </div>
              <div className="text-xs">
                <span className="text-fg-2">URL MCP untuk konektor ChatGPT</span>
                <code className="mt-1 block break-all">{new URL("/v1/mcp/" + pairing.deviceId, relayBaseUrl.trim()).toString()}</code>
              </div>
              <div className="text-xs">
                <span className="text-fg-2">Kode pengendali ChatGPT (rahasia)</span>
                <code className="mt-1 block max-h-20 overflow-auto break-all">{pairing.controllerCredential}</code>
              </div>
              <button type="button" onClick={() => void copyControllerCode()} className="w-full rounded-md border border-border px-3 py-2 text-xs font-medium">
                Salin data pairing pengendali
              </button>
              <p className="text-[11px] text-fg-2">
                Kode hanya ditampilkan di sesi ini. Jangan bagikan kepada orang lain. Pairing berlaku 24 jam.
              </p>
            </div>
          )}
          {message && <p role="status" className="break-words text-xs text-fg-2">{message}</p>}
          <p className="text-[11px] text-fg-2">
            Catatan: relay harus sudah dideploy. Pairing ini menghubungkan editor aktif; konektor ChatGPT tetap perlu disiapkan terpisah.
          </p>
        </section>
      )}
    </div>
  );
};

export default KenzoPairingPanel;

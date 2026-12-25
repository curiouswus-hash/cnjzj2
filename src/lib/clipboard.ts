export async function copyText(text: string, fallbackElement?: HTMLElement | null): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  try {
    if (window.isSecureContext && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 权限受限时继续尝试浏览器的复制命令。
  }

  const textarea = document.createElement('textarea');
  try {
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.readOnly = true;
    textarea.value = text;
    // showModal 会使弹窗外的控件无法选中。
    const modal = document.activeElement?.closest('dialog[open]');
    (modal ?? document.body).appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    if (document.execCommand('copy')) return true;
  } catch {
    // 浏览器可能不支持复制命令。
  } finally {
    textarea.remove();
  }

  if (fallbackElement) {
    const range = document.createRange();
    range.selectNodeContents(fallbackElement);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }
  return false;
}

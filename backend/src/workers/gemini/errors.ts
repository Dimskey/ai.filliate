export type ErrorType =
  | 'LoginRequired'
  | 'UploadFailed'
  | 'GeminiLimit'
  | 'GenerationTimeout'
  | 'DownloadFailed'
  | 'SelectorChanged'
  | 'BrowserClosed'
  | 'NetworkError'
  | 'UnknownError';

export function classifyWorkerError(message: string): ErrorType {
  const m = message.toLowerCase();
  if (m.includes('batas harian') || m.includes('limit reached')) return 'GeminiLimit';
  if (m.includes('login') || m.includes('session expired') || m.includes('servicelogin')) return 'LoginRequired';
  if (m.includes('could not find file input') || m.includes('uploaded')) return 'UploadFailed';
  if (m.includes('timeout') && m.includes('download')) return 'GenerationTimeout';
  if (m.includes('download') && (m.includes('failed') || m.includes('saveas'))) return 'DownloadFailed';
  if (m.includes('chat interface') || m.includes('selector') || m.includes('send button')) return 'SelectorChanged';
  if (m.includes('closed')) return 'BrowserClosed';
  if (m.includes('navigation') || m.includes('net') || m.includes('connection')) return 'NetworkError';
  return 'UnknownError';
}

import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification'

/** Windows-Benachrichtigung; fragt beim ersten Mal um Erlaubnis. */
export async function notify(title: string, body: string) {
  try {
    if (!(await isPermissionGranted()) && (await requestPermission()) !== 'granted') return
    sendNotification({ title, body })
  } catch (error) {
    console.warn('[App] Benachrichtigung fehlgeschlagen', error)
  }
}

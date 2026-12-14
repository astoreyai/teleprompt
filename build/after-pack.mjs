import { chmod, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { flipFuses, FuseVersion, FuseV1Options } from '@electron/fuses'

export default async function hardenPackagedElectron(context) {
  const extension = { darwin: '.app', mas: '.app', win32: '.exe', linux: '' }[
    context.electronPlatformName
  ]
  if (extension === undefined) throw new Error(`unsupported Electron platform: ${context.electronPlatformName}`)
  const executableName =
    context.electronPlatformName === 'linux'
      ? context.packager.executableName
      : context.packager.appInfo.productFilename
  const executablePath = join(context.appOutDir, `${executableName}${extension}`)
  await flipFuses(executablePath, {
    version: FuseVersion.V1,
    strictlyRequireAllFuses: true,
    resetAdHocDarwinSignature: context.electronPlatformName === 'darwin',
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    // Electron's stock Linux distribution does not ship browser_v8_context_snapshot.bin.
    // Enabling this fuse without that asset aborts before app startup.
    [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
    [FuseV1Options.WasmTrapHandlers]: true,
  })
  if (context.electronPlatformName === 'linux') {
    // Electron's archive can supply 0777 binaries and 0666 data even under umask 022.
    const root = context.appOutDir
    await chmod(root, 0o755)
    for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
      if (!entry.isDirectory() && !entry.isFile()) continue
      const path = join(entry.parentPath, entry.name)
      const executable = entry.isDirectory() || ((await stat(path)).mode & 0o111) !== 0
      await chmod(path, executable ? 0o755 : 0o644)
    }
  }
}

# Opens an installed Store app the way the Start menu does, and prints its process number.
param([Parameter(Mandatory)][string]$Id, [string]$Arguments = '')
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IApplicationActivationManager {
  [PreserveSig] int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string id, [MarshalAs(UnmanagedType.LPWStr)] string arguments, int options, out uint pid);
}
[ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")] class ApplicationActivationManager { }
public static class StoreApp {
  public static uint Open(string id, string arguments) {
    uint pid; int result = ((IApplicationActivationManager)new ApplicationActivationManager()).ActivateApplication(id, arguments, 0, out pid);
    Marshal.ThrowExceptionForHR(result); return pid;
  }
}
'@
[StoreApp]::Open($Id, $Arguments)

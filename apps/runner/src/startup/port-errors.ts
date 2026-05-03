export const formatPortInUseMessage = (port: number) => {
  return [
    `Sandpilot runner port ${port} is already in use.`,
    "",
    "Another runner or process is already listening on this port.",
    "",
    "Windows PowerShell:",
    `  Get-NetTCPConnection -LocalPort ${port} | Select-Object LocalAddress,LocalPort,State,OwningProcess`,
    "  Get-Process -Id <PID>",
    "  Stop-Process -Id <PID> -Force",
    "",
    "Unix/macOS:",
    `  lsof -i :${port}`,
    "  kill -9 <PID>",
    "",
    "After freeing the port, run pnpm dev:safe again."
  ].join("\n");
};

export const isPortInUseError = (error: unknown) => {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === "EADDRINUSE"
  );
};

// The `oyakata` command on Windows (see cli.ts in @oyakata/core): runs the script beside it with
// the app's executable as Node, handing on the command line exactly as it was written. A batch file
// would have cmd read that line again: cut at a line break, and "&", "|", "<", ">" and "%NAME%" in
// a message taken as cmd's own, so part of a message could run as a command.
//
// Built with the C# compiler that comes with Windows (see electron.vite.config.ts), so it keeps to
// what that one reads.

using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;

static class Launcher
{
    static int Main()
    {
        string runtime = Environment.GetEnvironmentVariable("OYAKATA_CLI_RUNTIME");
        if (string.IsNullOrEmpty(runtime)) return Fail("run this inside a session started by Oyakata");
        string script = Path.Combine(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location), "oyakata-cli.js");
        ProcessStartInfo start = new ProcessStartInfo(runtime, "\"" + script + "\" " + ArgumentsOf(Environment.CommandLine));
        // Started directly (no shell), with this command's own input and output.
        start.UseShellExecute = false;
        start.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1";
        try
        {
            using (Process child = Process.Start(start))
            {
                child.WaitForExit();
                return child.ExitCode;
            }
        }
        catch (Exception e)
        {
            return Fail("could not start (" + e.Message + ")");
        }
    }

    /** A command line without the program's name at its start. */
    static string ArgumentsOf(string line)
    {
        int end = line.StartsWith("\"") ? line.IndexOf('"', 1) + 1 : line.IndexOfAny(new char[] { ' ', '\t' });
        return end > 0 ? line.Substring(end).TrimStart(' ', '\t') : "";
    }

    static int Fail(string why)
    {
        Console.Error.WriteLine("oyakata: " + why);
        return 1;
    }
}

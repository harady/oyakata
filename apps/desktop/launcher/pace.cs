// Takes agents' own programs out of Windows' power throttling (see src/main/agentPace.ts):
//
//   oyakata-pace.exe look <agents' program names, with commas> <process id>...
//
// Windows keeps programs without a window to the slow cores of a processor that has fast and slow
// ones, and Node has no way to ask for others. What such a program starts is not changed: Windows
// does not pass this on. While the battery saver is on, they are put back to what Windows decides.
// It says `quick` or `usual`, which it did. In place of `look`, `quick` and `usual` do that one, and
// `say` changes nothing and says of each process how it is (for checks).
//
// A process that has ended, or is not ours, is passed over. Built with the C# compiler that comes
// with Windows, as oyakata.cs is, so it keeps to what that one reads.

using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

static class Pace
{
    [StructLayout(LayoutKind.Sequential)]
    struct Throttling { public uint Version, ControlMask, StateMask; }

    [StructLayout(LayoutKind.Sequential)]
    struct PowerStatus { public byte Line, Battery, Percent, Saver; public int Left, Full; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Entry
    {
        public int Size, Usage, Id; public IntPtr Heap; public int Module, Threads, Parent, Base, Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string File;
    }

    [DllImport("kernel32.dll")] static extern bool GetSystemPowerStatus(out PowerStatus status);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int id);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")] static extern bool SetProcessInformation(IntPtr process, int kind, ref Throttling state, int size);
    [DllImport("kernel32.dll")] static extern bool GetProcessInformation(IntPtr process, int kind, ref Throttling state, int size);
    [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(uint what, int id);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr list, ref Entry entry);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr list, ref Entry entry);

    const uint SET_INFORMATION = 0x0200, QUERY_LIMITED_INFORMATION = 0x1000, PROCESSES = 0x2, EXECUTION_SPEED = 1;
    const int POWER_THROTTLING = 4;

    static int Main(string[] args)
    {
        if (args.Length < 3) return 2;
        var asked = new HashSet<int>();
        for (int i = 2; i < args.Length; i++) { int id; if (int.TryParse(args[i], out id) && id > 0) asked.Add(id); }
        if (args[0] == "say") { foreach (int id in asked) Console.WriteLine(id + " " + HowIs(id)); return 0; }
        if (args[0] != "look" && args[0] != "quick" && args[0] != "usual") return 2;
        bool quick = args[0] == "quick" || (args[0] == "look" && !SaverOn());
        foreach (int id in WithAgentsUnder(asked, args[1].Split(','))) Set(id, quick);
        Console.WriteLine(quick ? "quick" : "usual");
        return 0;
    }

    static bool SaverOn()
    {
        PowerStatus status;
        return GetSystemPowerStatus(out status) && status.Saver == 1;
    }

    /**
     * Those asked for, and the agents they started where they are only what starts one: npm's
     * `node codex.js`, or a shell the agent was typed into, which may run npm's program in turn.
     */
    static HashSet<int> WithAgentsUnder(HashSet<int> asked, string[] agents)
    {
        var found = new HashSet<int>(asked);
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (string agent in agents) names.Add(agent + ".exe");
        var all = Processes();
        var starters = new HashSet<int>(asked);
        foreach (Entry one in all)
            if (asked.Contains(one.Parent) && (Is(one, "node.exe") || Is(one, "cmd.exe"))) starters.Add(one.Id);
        foreach (Entry one in all) if (starters.Contains(one.Parent) && names.Contains(one.File)) found.Add(one.Id);
        return found;
    }

    static bool Is(Entry process, string name) { return string.Equals(process.File, name, StringComparison.OrdinalIgnoreCase); }

    static List<Entry> Processes()
    {
        var all = new List<Entry>();
        IntPtr list = CreateToolhelp32Snapshot(PROCESSES, 0);
        if (list == new IntPtr(-1)) return all;
        var entry = new Entry();
        entry.Size = Marshal.SizeOf(typeof(Entry));
        for (bool more = Process32FirstW(list, ref entry); more; more = Process32NextW(list, ref entry)) all.Add(entry);
        CloseHandle(list);
        return all;
    }

    /** `quick`: never throttled. Otherwise Windows decides again, as for any program. */
    static void Set(int id, bool quick)
    {
        IntPtr process = OpenProcess(SET_INFORMATION, false, id);
        if (process == IntPtr.Zero) return;
        var state = new Throttling();
        state.Version = 1;
        state.ControlMask = quick ? EXECUTION_SPEED : 0;
        SetProcessInformation(process, POWER_THROTTLING, ref state, Marshal.SizeOf(typeof(Throttling)));
        CloseHandle(process);
    }

    static string HowIs(int id)
    {
        IntPtr process = OpenProcess(QUERY_LIMITED_INFORMATION, false, id);
        if (process == IntPtr.Zero) return "gone";
        var state = new Throttling();
        state.Version = 1;
        bool told = GetProcessInformation(process, POWER_THROTTLING, ref state, Marshal.SizeOf(typeof(Throttling)));
        CloseHandle(process);
        return !told ? "unknown" : state.ControlMask == EXECUTION_SPEED && state.StateMask == 0 ? "quick" : "usual";
    }
}

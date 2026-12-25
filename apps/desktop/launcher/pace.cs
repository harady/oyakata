// Takes agents' own programs out of Windows' power throttling (see src/main/agentPace.ts):
//
//   oyakata-pace.exe look <agents' program names, with commas> <process id>[@<time>]...
//
// Windows keeps programs without a window to the slow cores of a processor that has fast and slow
// ones, and Node has no way to ask for others. What such a program starts is not changed: Windows
// does not pass this on. Of a shell, what it runs is changed, not the shell. While the battery saver is on, they are put back to what Windows decides.
// It says `quick` or `usual`, which it did. In place of `look`, `quick` and `usual` do that one, and
// `say` changes nothing and says of each process how it is (for checks).
//
// A process that has ended, or is not ours, is passed over, and so is one that started after <time>
// (milliseconds since 1970): it is another, given the ID of the one that was meant. Built with the C# compiler that comes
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
    [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr process, out long created, out long ended, out long kernel, out long user);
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
        var asked = new Dictionary<int, long>();
        for (int i = 2; i < args.Length; i++)
        {
            string[] parts = args[i].Split('@');
            int id; long time;
            if (int.TryParse(parts[0], out id) && id > 0) asked[id] = parts.Length > 1 && long.TryParse(parts[1], out time) ? FileTime(time) : long.MaxValue;
        }
        if (args[0] == "say") { foreach (int id in asked.Keys) Console.WriteLine(id + " " + HowIs(id)); return 0; }
        if (args[0] != "look" && args[0] != "quick" && args[0] != "usual") return 2;
        bool quick = args[0] == "quick" || (args[0] == "look" && !SaverOn());
        foreach (KeyValuePair<int, long> one in Agents(asked, args[1].Split(','))) Set(one.Key, one.Value, quick);
        Console.WriteLine(quick ? "quick" : "usual");
        return 0;
    }

    /** As Windows counts time, and a moment more: its clock for programs is behind the one asked by up to 16 ms. */
    static long FileTime(long time) { return new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddMilliseconds(time + 50).ToFileTimeUtc(); }

    static bool SaverOn()
    {
        PowerStatus status;
        return GetSystemPowerStatus(out status) && status.Saver == 1;
    }

    /**
     * The agents' programs among those asked for (each with the latest it may have started), and when
     * each started. One that only starts the agent, npm's `node codex.js`, brings the agent with it.
     */
    static Dictionary<int, long> Agents(Dictionary<int, long> asked, string[] agents)
    {
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (string agent in agents) names.Add(agent + ".exe");
        var all = Processes();
        var found = new Dictionary<int, long>();
        foreach (Entry one in all) if (asked.ContainsKey(one.Id)) AddAgents(one, 0, asked[one.Id], all, names, found);
        return found;
    }

    /** Of a shell, what it runs: only the agent's command, as long as the agent runs. */
    static void AddAgents(Entry process, long earliest, long latest, List<Entry> all, HashSet<string> names, Dictionary<int, long> found)
    {
        long started = Started(process.Id);
        // What started before the one said to have started it was started by an earlier one of that ID.
        if (started == 0 || started < earliest || started > latest || found.ContainsKey(process.Id)) return;
        bool shell = Is(process, "powershell.exe") || Is(process, "pwsh.exe") || Is(process, "cmd.exe");
        if (!shell) found[process.Id] = started;
        foreach (Entry one in all)
            if (one.Parent == process.Id && one.Id != process.Id && (shell ? !Is(one, "conhost.exe") : names.Contains(one.File)))
                AddAgents(one, started, long.MaxValue, all, names, found);
    }

    /** When it started, 0 for one that is gone or not ours. */
    static long Started(int id)
    {
        IntPtr process = OpenProcess(QUERY_LIMITED_INFORMATION, false, id);
        if (process == IntPtr.Zero) return 0;
        long started = Started(process);
        CloseHandle(process);
        return started;
    }

    static long Started(IntPtr process)
    {
        long started, ended, kernel, user;
        return GetProcessTimes(process, out started, out ended, out kernel, out user) ? started : 0;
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

    /** `quick`: never throttled. Otherwise Windows decides again, as for any program. Only the one that `started` then. */
    static void Set(int id, long started, bool quick)
    {
        IntPtr process = OpenProcess(SET_INFORMATION | QUERY_LIMITED_INFORMATION, false, id);
        if (process == IntPtr.Zero) return;
        if (Started(process) != started) { CloseHandle(process); return; }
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

//go:build windows

// Library Folders for Stremio - setup app.
// One program that installs, repairs and uninstalls the Library folders interface for the
// Stremio desktop app. Its window is a small page shown in an Edge app window.
// Run with --repair (no window) to re-apply folders after a Stremio update; the installer
// schedules that every few minutes.
package main

import (
	"archive/zip"
	"bytes"
	"crypto/rand"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

//go:embed assets/folders-ui.zip
var uiZip []byte

//go:embed assets/prelude.js
var prelude string

//go:embed assets/font.ttf
var font []byte

//go:embed page.html
var page string

//go:embed icon.png
var icon []byte

const (
	taskName   = "Stremio Library Folders"
	regKey     = `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\StremioLibraryFolders`
	prefix     = "STREMIO_SERVER_DEV_MODE"
	stockURL   = prefix + "https://web.stremio.com/"
	foldersURL = prefix + "http://127.0.0.1:17641/#"
	marker     = "/* Stremio Library Folders:"
	version    = "1.1.2"
	appExeName = "Library Folders for Stremio.exe"
)

var (
	localAppData = os.Getenv("LOCALAPPDATA")
	stremioDir   = filepath.Join(localAppData, "Programs", "Stremio")
	stremioExe   = filepath.Join(stremioDir, "stremio-shell-ng.exe")
	serverJS     = filepath.Join(stremioDir, "server.js")
	dataDir      = filepath.Join(localAppData, "StremioLibraryFolders")
	backupDir    = filepath.Join(dataDir, "backup")
	installedExe = filepath.Join(dataDir, appExeName)
)

func hidden(name string, args ...string) *exec.Cmd {
	cmd := exec.Command(name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	return cmd
}

func stremioRunning() bool {
	out, err := hidden("tasklist.exe", "/FI", "IMAGENAME eq stremio-shell-ng.exe", "/FO", "CSV", "/NH").Output()
	return err == nil && strings.Contains(strings.ToLower(string(out)), "stremio-shell-ng.exe")
}

func closeStremio() {
	for _, image := range []string{"stremio-shell-ng.exe", "stremio-runtime.exe"} {
		_ = hidden("taskkill.exe", "/F", "/T", "/IM", image).Run()
	}
	for i := 0; i < 25 && stremioRunning(); i++ {
		time.Sleep(200 * time.Millisecond)
	}
	time.Sleep(800 * time.Millisecond)
}

func copyFile(from, to string) error {
	data, err := os.ReadFile(from)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(to), 0o755); err != nil {
		return err
	}
	return os.WriteFile(to, data, 0o644)
}

// ---- status -------------------------------------------------------------------------------

type status struct {
	Stremio   bool   `json:"stremio"`
	Installed bool   `json:"installed"`
	Supported bool   `json:"supported"`
	Running   bool   `json:"running"`
	Version   string `json:"version"`
}

func exeState() (patched bool, supported bool) {
	data, err := os.ReadFile(stremioExe)
	if err != nil {
		return false, false
	}
	patched = bytes.Contains(data, []byte(foldersURL))
	return patched, patched || bytes.Contains(data, []byte(stockURL))
}

func currentStatus() status {
	s := status{Version: version}
	if _, err := os.Stat(stremioExe); err != nil {
		return s
	}
	s.Stremio = true
	patched, supported := exeState()
	s.Supported = supported
	server, _ := os.ReadFile(serverJS)
	_, uiErr := os.Stat(filepath.Join(dataDir, "folders-ui", "index.html"))
	s.Installed = patched && bytes.HasPrefix(server, []byte(marker)) && uiErr == nil
	s.Running = stremioRunning()
	return s
}

// ---- repair: put folders back in place if Stremio's files are stock -----------------------

var errUnsupported = errors.New("This version of Stremio isn't supported yet. Nothing was changed.")

// repair switches folders on. It returns (changed, error). When Stremio is running with an
// unpatched program file it does nothing and reports busy, because Windows locks that file.
func repair() (bool, error) {
	exeData, err := os.ReadFile(stremioExe)
	if err != nil {
		return false, errors.New("Stremio for Windows isn't installed on this PC.")
	}
	server, err := os.ReadFile(serverJS)
	if err != nil {
		return false, errors.New("Stremio's files couldn't be read.")
	}
	exeDone := bytes.Contains(exeData, []byte(foldersURL))
	at := bytes.Index(exeData, []byte(stockURL))
	serverDone := bytes.HasPrefix(server, []byte(prelude))
	if exeDone && serverDone {
		return false, nil
	}
	if !exeDone && at < 0 {
		return false, errUnsupported
	}
	if !exeDone && stremioRunning() {
		return false, errBusy
	}
	if err := os.MkdirAll(backupDir, 0o755); err != nil {
		return false, err
	}
	if !serverDone {
		original := server
		if bytes.HasPrefix(server, []byte(marker)) {
			// An older folders version is in place: swap it for this one.
			if end := bytes.Index(server, []byte("})();\n")); end >= 0 {
				original = server[end+6:]
			}
		} else if err := os.WriteFile(filepath.Join(backupDir, "server.original.js"), server, 0o644); err != nil {
			return false, err
		}
		if err := os.WriteFile(serverJS, append([]byte(prelude), original...), 0o644); err != nil {
			return false, err
		}
	}
	if !exeDone {
		if err := os.WriteFile(filepath.Join(backupDir, "stremio-shell-ng.original.exe"), exeData, 0o644); err != nil {
			return false, err
		}
		patched := append([]byte(nil), exeData...)
		copy(patched[at:], foldersURL)
		if err := os.WriteFile(stremioExe, patched, 0o644); err != nil {
			return false, err
		}
	}
	return true, nil
}

var errBusy = errors.New("busy")

func runRepairQuietly() {
	note := func(text string) {
		_ = os.WriteFile(filepath.Join(dataDir, "last-check.txt"), []byte(time.Now().Format(time.RFC3339)+"  "+text+"\r\n"), 0o644)
	}
	if _, err := os.Stat(filepath.Join(dataDir, "folders-ui", "index.html")); err != nil {
		note("Folders are not installed.")
		return
	}
	changed, err := repair()
	switch {
	case errors.Is(err, errBusy):
		note("Waiting for Stremio to close.")
	case err != nil:
		note(err.Error())
	case changed:
		note("Folders switched back on.")
	default:
		note("Folders are on.")
	}
}

// ---- install / uninstall ------------------------------------------------------------------

func writeUI() error {
	target := filepath.Join(dataDir, "folders-ui")
	_ = os.RemoveAll(target)
	archive, err := zip.NewReader(bytes.NewReader(uiZip), int64(len(uiZip)))
	if err != nil {
		return err
	}
	for _, file := range archive.File {
		out := filepath.Join(target, filepath.FromSlash(file.Name))
		if !strings.HasPrefix(out, target+string(os.PathSeparator)) {
			continue
		}
		if file.FileInfo().IsDir() {
			if err := os.MkdirAll(out, 0o755); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(out), 0o755); err != nil {
			return err
		}
		reader, err := file.Open()
		if err != nil {
			return err
		}
		data, err := io.ReadAll(reader)
		reader.Close()
		if err != nil {
			return err
		}
		if err := os.WriteFile(out, data, 0o644); err != nil {
			return err
		}
	}
	return nil
}

func install(step func(string)) error {
	if _, err := os.Stat(stremioExe); err != nil {
		return errors.New("Stremio for Windows wasn't found. Install Stremio from stremio.com, open it once, then try again.")
	}
	if _, supported := exeState(); !supported {
		return errUnsupported
	}
	step("Closing Stremio")
	closeStremio()

	step("Copying the folders interface")
	if err := os.MkdirAll(backupDir, 0o755); err != nil {
		return err
	}
	if err := writeUI(); err != nil {
		return fmt.Errorf("couldn't copy the folders interface: %w", err)
	}
	if self, err := os.Executable(); err == nil && !strings.EqualFold(filepath.Clean(self), filepath.Clean(installedExe)) {
		if err := copyFile(self, installedExe); err != nil {
			return fmt.Errorf("couldn't copy the setup app: %w", err)
		}
	}
	// Tidy up earlier versions (script installer and files kept inside Stremio's folder).
	if old := filepath.Join(stremioDir, "folders-ui-backup"); dirExists(old) {
		entries, _ := os.ReadDir(old)
		for _, entry := range entries {
			target := filepath.Join(backupDir, entry.Name())
			if _, err := os.Stat(target); err != nil {
				_ = copyFile(filepath.Join(old, entry.Name()), target)
			}
		}
		_ = os.RemoveAll(old)
	}
	_ = os.RemoveAll(filepath.Join(stremioDir, "folders-ui"))
	for _, leftover := range []string{"prelude.js", "repair.ps1", "run-hidden.vbs", "uninstall.ps1"} {
		_ = os.Remove(filepath.Join(dataDir, leftover))
	}

	step("Switching folders on")
	if _, err := repair(); err != nil {
		return err
	}

	step("Keeping folders on after Stremio updates")
	run := `"` + installedExe + `" --repair`
	if err := hidden("schtasks.exe", "/Create", "/F", "/TN", taskName, "/SC", "MINUTE", "/MO", "5", "/TR", run).Run(); err != nil {
		return errors.New("couldn't set up the update check (Windows Task Scheduler refused).")
	}
	_ = hidden("reg.exe", "add", regKey, "/f", "/v", "DisplayName", "/d", "Library Folders for Stremio").Run()
	_ = hidden("reg.exe", "add", regKey, "/f", "/v", "DisplayVersion", "/d", version).Run()
	_ = hidden("reg.exe", "add", regKey, "/f", "/v", "Publisher", "/d", "Library Folders (unofficial)").Run()
	_ = hidden("reg.exe", "add", regKey, "/f", "/v", "DisplayIcon", "/d", installedExe).Run()
	_ = hidden("reg.exe", "add", regKey, "/f", "/v", "UninstallString", "/d", `"`+installedExe+`"`).Run()
	_ = hidden("reg.exe", "add", regKey, "/f", "/v", "InstallLocation", "/d", dataDir).Run()
	_ = hidden("reg.exe", "add", regKey, "/f", "/v", "NoModify", "/t", "REG_DWORD", "/d", "1").Run()
	_ = hidden("reg.exe", "add", regKey, "/f", "/v", "NoRepair", "/t", "REG_DWORD", "/d", "1").Run()

	step("Opening Stremio")
	_ = exec.Command(stremioExe).Start()
	return nil
}

func uninstall(step func(string)) error {
	step("Removing the update check")
	_ = hidden("schtasks.exe", "/Delete", "/F", "/TN", taskName).Run()
	step("Closing Stremio")
	closeStremio()
	step("Putting Stremio back to normal")
	for _, dir := range []string{backupDir, filepath.Join(stremioDir, "folders-ui-backup")} {
		if data, err := os.ReadFile(filepath.Join(dir, "stremio-shell-ng.original.exe")); err == nil {
			if err := os.WriteFile(stremioExe, data, 0o644); err != nil {
				return fmt.Errorf("couldn't restore Stremio's program file: %w", err)
			}
		}
		if data, err := os.ReadFile(filepath.Join(dir, "server.original.js")); err == nil {
			if err := os.WriteFile(serverJS, data, 0o644); err != nil {
				return fmt.Errorf("couldn't restore Stremio's server file: %w", err)
			}
		}
	}
	// Safety net: if no backup existed, undo the change in place.
	if exeData, err := os.ReadFile(stremioExe); err == nil {
		if at := bytes.Index(exeData, []byte(foldersURL)); at >= 0 {
			copy(exeData[at:], stockURL)
			_ = os.WriteFile(stremioExe, exeData, 0o644)
		}
	}
	if server, err := os.ReadFile(serverJS); err == nil && bytes.HasPrefix(server, []byte(marker)) {
		if end := bytes.Index(server, []byte("})();\n")); end >= 0 {
			_ = os.WriteFile(serverJS, server[end+6:], 0o644)
		}
	}
	_ = os.RemoveAll(filepath.Join(stremioDir, "folders-ui"))
	_ = os.RemoveAll(filepath.Join(stremioDir, "folders-ui-backup"))
	_ = hidden("reg.exe", "delete", regKey, "/f").Run()

	step("Cleaning up")
	self, _ := os.Executable()
	if strings.EqualFold(filepath.Clean(self), filepath.Clean(installedExe)) {
		// This app is running from the install folder; remove everything else now and the
		// folder itself a few seconds after the window closes.
		entries, _ := os.ReadDir(dataDir)
		for _, entry := range entries {
			if !strings.EqualFold(entry.Name(), appExeName) {
				_ = os.RemoveAll(filepath.Join(dataDir, entry.Name()))
			}
		}
		removeOnExit = true
	} else {
		_ = os.RemoveAll(dataDir)
	}
	return nil
}

var removeOnExit bool

func dirExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

// ---- window -------------------------------------------------------------------------------

type job struct {
	mu      sync.Mutex
	Running bool   `json:"running"`
	Step    string `json:"step"`
	Done    bool   `json:"done"`
	Error   string `json:"error"`
	Action  string `json:"action"`
}

func (j *job) snapshot() map[string]any {
	j.mu.Lock()
	defer j.mu.Unlock()
	return map[string]any{"running": j.Running, "step": j.Step, "done": j.Done, "error": j.Error, "action": j.Action}
}

func findEdge() string {
	for _, base := range []string{os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramFiles"), localAppData} {
		if base == "" {
			continue
		}
		candidate := filepath.Join(base, "Microsoft", "Edge", "Application", "msedge.exe")
		if _, err := os.Stat(candidate); err == nil {
			return candidate
		}
	}
	return ""
}

func randomToken() string {
	buf := make([]byte, 16)
	_, _ = rand.Read(buf)
	return hex.EncodeToString(buf)
}

func showWindow() {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return
	}
	token := randomToken()
	base := "/" + token
	host := listener.Addr().String()
	var current job
	lastSeen := time.Now()
	var pageSeen atomic.Bool
	closed := make(chan struct{}, 1)
	var seenMu sync.Mutex

	mux := http.NewServeMux()
	guard := func(handler http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if r.Host != host {
				http.Error(w, "forbidden", http.StatusForbidden)
				return
			}
			seenMu.Lock()
			lastSeen = time.Now()
			seenMu.Unlock()
			pageSeen.Store(true)
			w.Header().Set("Cache-Control", "no-store")
			handler(w, r)
		}
	}
	writeJSON := func(w http.ResponseWriter, value any) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(value)
	}
	mux.HandleFunc(base+"/", guard(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = io.WriteString(w, page)
	}))
	mux.HandleFunc(base+"/font.ttf", guard(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "font/ttf")
		_, _ = w.Write(font)
	}))
	mux.HandleFunc(base+"/icon.png", guard(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(icon)
	}))
	mux.HandleFunc(base+"/status", guard(func(w http.ResponseWriter, r *http.Request) {
		result := map[string]any{"status": currentStatus(), "job": current.snapshot()}
		writeJSON(w, result)
	}))
	mux.HandleFunc(base+"/bye", guard(func(w http.ResponseWriter, r *http.Request) {
		select {
		case closed <- struct{}{}:
		default:
		}
	}))
	mux.HandleFunc(base+"/run", guard(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "method", http.StatusMethodNotAllowed)
			return
		}
		action := r.URL.Query().Get("action")
		if action != "install" && action != "uninstall" {
			http.Error(w, "action", http.StatusBadRequest)
			return
		}
		current.mu.Lock()
		if current.Running {
			current.mu.Unlock()
			writeJSON(w, map[string]any{"ok": false})
			return
		}
		current.Running, current.Done, current.Error, current.Step, current.Action = true, false, "", "Starting", action
		current.mu.Unlock()
		go func() {
			step := func(text string) { current.mu.Lock(); current.Step = text; current.mu.Unlock() }
			var err error
			if action == "install" {
				err = install(step)
			} else {
				err = uninstall(step)
			}
			current.mu.Lock()
			current.Running, current.Done = false, true
			if err != nil {
				current.Error = err.Error()
			}
			current.mu.Unlock()
		}()
		writeJSON(w, map[string]any{"ok": true})
	}))

	server := &http.Server{Handler: mux}
	go func() { _ = server.Serve(listener) }()
	url := "http://" + host + base + "/"

	profile := filepath.Join(os.TempDir(), "library-folders-setup-window")
	if edge := findEdge(); edge != "" {
		_ = exec.Command(edge, "--app="+url, "--user-data-dir="+profile, "--window-size=560,760",
			"--no-first-run", "--no-default-browser-check", "--disable-features=Translate", "--disable-extensions").Start()
	} else {
		_ = hidden("rundll32.exe", "url.dll,FileProtocolHandler", url).Start()
	}
	// Edge hands the window to its own processes, so watch the page instead: it checks in every
	// second and says goodbye when the window closes.
	started := time.Now()
	for {
		select {
		case <-closed:
			// A reload also says goodbye; only quit if the page doesn't come back.
			time.Sleep(3 * time.Second)
			seenMu.Lock()
			back := time.Since(lastSeen) < 2500*time.Millisecond
			seenMu.Unlock()
			if !back {
				waitWhileBusy(&current)
				finish()
				return
			}
		case <-time.After(time.Second):
		}
		seenMu.Lock()
		idle := time.Since(lastSeen)
		seenMu.Unlock()
		current.mu.Lock()
		busy := current.Running
		current.mu.Unlock()
		neverOpened := !pageSeen.Load() && time.Since(started) > 90*time.Second
		if !busy && (neverOpened || (pageSeen.Load() && idle > 3*time.Minute)) {
			finish()
			return
		}
	}
}

func waitWhileBusy(current *job) {
	for {
		current.mu.Lock()
		busy := current.Running
		current.mu.Unlock()
		if !busy {
			return
		}
		time.Sleep(200 * time.Millisecond)
	}
}

func finish() {
	if removeOnExit {
		script := `ping 127.0.0.1 -n 4 >nul & rmdir /s /q "` + dataDir + `"`
		_ = hidden("cmd.exe", "/c", script).Start()
	}
	os.Exit(0)
}

func main() {
	for _, arg := range os.Args[1:] {
		if arg == "--repair" {
			runRepairQuietly()
			return
		}
	}
	showWindow()
}

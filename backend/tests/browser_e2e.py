# Optional browser check (needs playwright, a running server and demo data with password demo-pass-2026).
import os; os.makedirs("shots", exist_ok=True)
from playwright.sync_api import sync_playwright, expect
B="http://127.0.0.1:8000"; S="shots"
errors=[]
with sync_playwright() as p:
    br=p.chromium.launch(args=["--use-gl=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
    def session(email, w=1440, h=900, shot=False):
        pg=br.new_context(viewport={"width":w,"height":h}).new_page()
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.goto(B); 
        if shot: pg.wait_for_timeout(2500); pg.screenshot(path=f"{S}/1-login.png")
        pg.get_by_label("User ID").fill(email); pg.get_by_label("Password").fill("demo-pass-2026")
        pg.get_by_role("button",name="Sign in").click(); expect(pg.get_by_role("navigation",name="Breadcrumb")).to_be_visible()
        return pg
    emp=session("EMP001",shot=True); emp.wait_for_timeout(1500)
    emp.get_by_role("button",name="New task").click()
    emp.get_by_role("combobox",name="Client").click(); emp.get_by_placeholder("Type to search").fill("Cedar"); emp.get_by_role("option",name="Demo Cedar Foods LLP").click()
    emp.get_by_role("combobox",name="Work category").click(); emp.get_by_role("option",name="GSTR-3B").click()
    emp.get_by_label("Task description").fill("E2E check: ITC reconciliation for November")
    emp.screenshot(path=f"{S}/2-new-task.png")
    emp.get_by_role("button",name="Submit for review").click(); expect(emp.get_by_text("Sent to the CA for review")).to_be_visible()
    emp.wait_for_timeout(1000); emp.screenshot(path=f"{S}/3-employee.png",full_page=True)
    ca=session("CAADMIN01"); ca.wait_for_timeout(1500); ca.screenshot(path=f"{S}/4-ca-overview.png",full_page=True)
    ca.goto(B+"/tasks"); ca.get_by_label("Search tasks").fill("E2E check"); expect(ca.get_by_text("1 to 1 of 1")).to_be_visible()
    ca.get_by_role("link",name="Demo Cedar Foods LLP").click()
    ca.get_by_role("button",name="Request correction").click(); ca.get_by_label("Correction comment").fill("Mention the ITC difference amount."); ca.get_by_role("button",name="Send back").click()
    expect(ca.get_by_text("Correction requested", exact=True)).to_be_visible()
    emp.goto(B); emp.get_by_text("Mention the ITC difference amount.").first.wait_for(); emp.locator("a",has_text="Mention the ITC difference amount.").click()
    emp.get_by_role("button",name="Correct and resubmit").click(); emp.get_by_label("Task description").fill("E2E check: ITC reconciled, difference Rs 0")
    emp.get_by_role("button",name="Save and resubmit").click(); expect(emp.get_by_text("resubmitted").first).to_be_visible()
    ca.reload(); ca.get_by_role("button",name="Approve").click(); ca.get_by_role("dialog").get_by_role("button",name="Approve").click()
    expect(ca.get_by_text("Approved by")).to_be_visible(); ca.wait_for_timeout(3500); ca.screenshot(path=f"{S}/5-task-history.png",full_page=True)
    ca.goto(B+"/tasks"); ca.wait_for_timeout(1500); ca.screenshot(path=f"{S}/6-review-list.png")
    m=session("EMP001",390,844); m.wait_for_timeout(1500); m.screenshot(path=f"{S}/7-mobile.png")
    print("overflow", m.evaluate("document.documentElement.scrollWidth - innerWidth"))
    # new screens: allot, submit, approve, attendance, payment, calendar
    ca.goto(B+"/allotment"); ca.get_by_role("button",name="Assign task").click()
    d=ca.get_by_role("dialog"); d.get_by_label("Asha").check()
    d.get_by_role("combobox",name="Client").click(); ca.get_by_placeholder("Type to search").fill("Cedar"); ca.get_by_role("option",name="Demo Cedar Foods LLP").click()
    d.get_by_role("combobox",name="Category").click(); ca.get_by_role("option",name="Certifications").click()
    d.get_by_label("Task title").fill("E2E turnover certificate"); d.get_by_role("button",name="Assign task").click()
    expect(ca.get_by_text("Task assigned")).to_be_visible()
    emp.goto(B+"/allotment"); emp.get_by_label("Status",exact=True).select_option("Completed"); emp.get_by_role("button",name="Submit").click(); expect(emp.get_by_text("Sent to the CA")).to_be_visible()
    ca.reload(); ca.get_by_role("button",name="Approve").click(); expect(ca.locator("[data-sonner-toast]",has_text="Approved")).to_be_visible()
    ca.goto(B+"/attendance"); ca.get_by_role("button",name="Present").first.click(); ca.get_by_role("button",name="Absent").nth(1).click()
    ca.get_by_role("button",name="Save changes").click(); expect(ca.get_by_text("Attendance saved")).to_be_visible(); ca.wait_for_timeout(800); ca.screenshot(path=f"{S}/8-attendance.png",full_page=True)
    ca.goto(B+"/payments"); ca.get_by_role("button",name="Add invoice").click(); d=ca.get_by_role("dialog")
    d.get_by_role("combobox",name="Client").click(); ca.get_by_placeholder("Type to search").fill("Cedar"); ca.get_by_role("option",name="Demo Cedar Foods LLP").click()
    d.get_by_label("Invoice or reference number").fill("E2E-1"); d.get_by_label("Amount (₹)").fill("5000"); d.get_by_role("button",name="Save invoice").click()
    ca.get_by_role("button",name="Demo Cedar Foods LLP · E2E-1").click(); ca.get_by_label("Amount received").fill("2000"); ca.get_by_role("button",name="Record receipt").click()
    expect(ca.get_by_text("₹3,000.00").first).to_be_visible(); ca.screenshot(path=f"{S}/9-payments.png",full_page=True)
    ca.goto(B+"/calendar"); ca.get_by_role("button",name="Add",exact=True).click(); d=ca.get_by_role("dialog")
    d.get_by_label("Type").select_option("firm"); d.get_by_label("Title").fill("E2E office meeting"); d.get_by_role("button",name="Save").click()
    expect(ca.get_by_text("E2E office meeting")).to_be_visible(); ca.wait_for_timeout(800); ca.screenshot(path=f"{S}/10-calendar.png",full_page=True)
    ca.goto(B+"/worksheet")
    with ca.expect_download() as dl: ca.get_by_role("link",name="Excel").click()
    assert dl.value.suggested_filename.endswith(".xlsx")
    ca.goto(B); expect(ca.get_by_text("E2E office meeting")).to_be_visible(); ca.wait_for_timeout(1500); ca.screenshot(path=f"{S}/11-overview.png",full_page=True)
    for path in ["/","/allotment","/attendance","/worksheet","/payments","/calendar"]:
        m.goto(B+path); m.wait_for_timeout(900)
        print(path, "mobile overflow", m.evaluate("document.documentElement.scrollWidth - innerWidth"))
    br.close()
print("FLOW OK; page errors:",errors)

# installable app and notification centre
with sync_playwright() as p:
    br = p.chromium.launch()
    pg = br.new_context(viewport={"width": 390, "height": 844}).new_page()
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(B); pg.get_by_label("User ID").fill("EMP001"); pg.get_by_label("Password").fill("demo-pass-2026")
    pg.get_by_role("button", name="Sign in").click()
    pg.get_by_role("link", name="Notifications,").click()
    expect(pg.get_by_text("New task assigned").first).to_be_visible()
    pg.screenshot(path=f"{S}/12-notifications.png")
    assert pg.evaluate("navigator.serviceWorker.ready.then(r => !!r.active)")
    cdp = pg.context.new_cdp_session(pg)
    print("manifest errors", cdp.send("Page.getAppManifest")["errors"])
    print("install blockers", cdp.send("Page.getInstallabilityErrors")["installabilityErrors"])
    print("overflow", pg.evaluate("document.documentElement.scrollWidth - innerWidth"))
    br.close()
print("PWA OK; page errors:", errors)

# voice task: stand-in microphone and speaker; the conversation and the server are real
STUB = """window.said=[]; window.spoken=[];
window.SpeechRecognition = class { start(){ setTimeout(()=>{ const t=window.said.shift()||''; if(t) this.onresult({results:[[{transcript:t}]]}); this.onend(); },150) } stop(){} abort(){} };
window.speechSynthesis.speak = (u)=>{ if(u.text) window.spoken.push(u.text); setTimeout(()=>u.onend&&u.onend(new Event('end')),50) };
window.speechSynthesis.cancel = ()=>{};"""
with sync_playwright() as p:
    br = p.chromium.launch()
    pg = br.new_context(viewport={"width": 390, "height": 844}).new_page()
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.add_init_script(STUB)
    pg.goto(B); pg.get_by_label("User ID").fill("CAADMIN01"); pg.get_by_label("Password").fill("demo-pass-2026")
    pg.get_by_role("button", name="Sign in").click()
    total = lambda: pg.evaluate("fetch('/api/assignments').then(r=>r.json()).then(d=>(d.items||d).length)")
    speak = pg.get_by_role("button", name="Speak task")
    speak.wait_for()
    def talk(*lines):
        pg.evaluate("l => { window.said = l; window.spoken = [] }", list(lines)); speak.click()
    before = total()
    for reply in (["no"], ["not now yes"], ["what", "maybe"]):
        talk("Asha TDS for Cedar tomorrow urgent", *reply)
        pg.wait_for_function("window.spoken.length >= 2"); pg.wait_for_timeout(900)
        assert total() == before, reply
        if pg.get_by_role("button", name="Close").is_visible(): pg.get_by_role("button", name="Close").click()
    talk("TDS for Cedar tomorrow", "Asha", "yes")
    expect(pg.get_by_text("Task assigned", exact=True)).to_be_visible()
    assert total() == before + 1
    expect(pg.get_by_role("dialog")).to_have_count(0, timeout=10000)
    talk()  # silence: the app must give up safely, offering only the Speak button
    expect(pg.get_by_role("button", name="Speak", exact=True)).to_be_visible(timeout=40000)
    assert pg.get_by_role("button", name="Assign task").count() == 0 and total() == before + 1
    pg.screenshot(path=f"{S}/14-voice-retry.png")
    print("spoken:", pg.evaluate("window.spoken"))
    br.close()
print("VOICE OK; page errors:", errors)

# recorded voice path: Chromium's fake microphone beeps; only the speech service is stood in for
with sync_playwright() as p:
    br = p.chromium.launch(args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"])
    ctx = br.new_context(viewport={"width": 390, "height": 844}); ctx.grant_permissions(["microphone"])
    pg = ctx.new_page(); pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.add_init_script("window.speechSynthesis.speak=(u)=>setTimeout(()=>u.onend&&u.onend(new Event('end')),50); window.speechSynthesis.cancel=()=>{};")
    lines, clips = ["Asha TDS for Cedar tomorrow", "Yes."], []
    pg.route("**/api/voice/engine", lambda r: r.fulfill(json={"cloud": True}))
    def fake(route):
        clips.append((len(route.request.post_data_buffer or b""), route.request.url.split("?")[1]))
        route.fulfill(json={"text": lines.pop(0) if lines else ""})
    pg.route("**/api/voice/transcribe*", fake)
    pg.goto(B); pg.get_by_label("User ID").fill("CAADMIN01"); pg.get_by_label("Password").fill("demo-pass-2026")
    pg.get_by_role("button", name="Sign in").click()
    pg.wait_for_timeout(1500)
    pg.get_by_role("button", name="Speak task").click()
    expect(pg.get_by_role("meter")).to_be_visible(timeout=3000)
    pg.wait_for_timeout(600); pg.screenshot(path=f"{S}/15-recording.png")
    try:
        expect(pg.get_by_text("Task assigned", exact=True)).to_be_visible(timeout=45000)
    finally:
        print("clips", clips, pg.get_by_role("dialog").all_inner_texts())
    br.close()
print("RECORDER OK; page errors:", errors)

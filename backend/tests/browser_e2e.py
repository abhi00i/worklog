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
        pg.get_by_label("Email").fill(email); pg.get_by_label("Password").fill("demo-pass-2026")
        pg.get_by_role("button",name="Sign in").click(); expect(pg.get_by_role("navigation",name="Breadcrumb")).to_be_visible()
        return pg
    emp=session("asha@demo.local",shot=True); emp.wait_for_timeout(1500)
    emp.get_by_role("button",name="New task").click()
    emp.get_by_role("combobox",name="Client").click(); emp.get_by_placeholder("Type to search").fill("Cedar"); emp.get_by_role("option",name="Demo Cedar Foods LLP").click()
    emp.get_by_role("combobox",name="Work category").click(); emp.get_by_role("option",name="GSTR-3B").click()
    emp.get_by_label("Task description").fill("E2E check: ITC reconciliation for November")
    emp.screenshot(path=f"{S}/2-new-task.png")
    emp.get_by_role("button",name="Submit for review").click(); expect(emp.get_by_text("Sent to the CA for review")).to_be_visible()
    emp.wait_for_timeout(1000); emp.screenshot(path=f"{S}/3-employee.png",full_page=True)
    ca=session("ca@demo.local"); ca.wait_for_timeout(1500); ca.screenshot(path=f"{S}/4-ca-overview.png",full_page=True)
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
    m=session("asha@demo.local",390,844); m.wait_for_timeout(1500); m.screenshot(path=f"{S}/7-mobile.png")
    print("overflow", m.evaluate("document.documentElement.scrollWidth - innerWidth"))
    br.close()
print("FLOW OK; page errors:",errors)

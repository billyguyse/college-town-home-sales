"""Serve the static project and cross-check the rendered analyses against SQLite."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from shutil import which
from sqlite3 import connect
from statistics import median, mean
from threading import Thread

from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
db = connect((root / 'data/college_town_home_sales.sqlite').as_uri() + '?mode=ro', uri=True)
valid = 'sale_price between 10000 and 5000000'
place = "city||', '||state"
days = "julianday(contract_date)-julianday(list_date)"


def values(field, condition='1', *params):
    sql = f'select {field} from home_sales where {condition}'
    return [x for x, in db.execute(sql, params) if x is not None]


def money(x):
    return f'${x:,.0f}' if int(x) == x else f'${x:,.2f}'


def check(page):
    page.wait_for_selector('#q10')
    assert '35,371' in page.inner_text('#stats')
    charts = {i: page.locator(f'#q{i} .row').all_inner_texts() for i in range(1, 11)}

    def row(i, name):
        return next(x for x in charts[i] if x.startswith(name))

    ranks = [{}, {}]
    for city in set(values(place)):
        where = place + '=?'
        scope = where + ' and ' + valid
        a = values('sale_price', where, city)
        b = values('sale_price', scope, city)
        for ranking, group in zip(ranks, (a, b)):
            ranking[city] = mean(group)
        assert money(median(b)) in row(1, city)
        assert all(money(x) in row(2, city) for x in (mean(a), median(a)))
        for i, group, result in [
            (7, values('sale_price', scope+' and beds=3', city), money),
            (8, values(days, scope, city), lambda x: f'{x:g} days')
        ]:
            assert result(median(group)) in row(i, city)
            assert f'{len(group):,} sales' in row(i, city)
    for city in ranks[0]:
        ids = [1+sum(v > r[city] for v in r.values()) for r in ranks]
        assert '#%d → #%d' % tuple(ids) in row(3, city)
    for u in set(values('university')):
        where = valid+' and university=?'
        x, y = [median(values('sale_price', where+' and substr(sale_date,1,4)=?', u, yr))
                for yr in ('2024', '2025')]
        assert f'{100*(y-x)/x:.3f}%' in row(4, u)
        assert f'{median(values(days, where, u)):g} days' in row(5, u)
        ratio = values('100.0*sum(tax_annual_amount)/sum(sale_price)',
                       where+' and tax_annual_amount>0 and tax_annual_amount<sale_price*0.1', u)[0]
        assert f'{ratio:.3f}%' in row(6, u)
    assert len(charts[9]) == 12
    for m, label in enumerate(charts[9], 1):
        n = values('count(*)', "city='Ann Arbor' and sale_date like ?", f'2025-{m:02}-%')[0]
        assert str(n) in label
    miles = values('miles_to_campus', valid+" and university='Purdue University' and beds>=3 and sale_price<=400000")
    assert f'{median(miles)} miles across {len(miles):,}' in page.inner_text('#q10')
    assert page.locator('nav .current').inner_text() == 'Explore'
    assert page.locator('#questions figcaption').count() == 10
    for i, expected in enumerate([1, 1, 1, 1, 4, 1, 1, 5, 1, 1], 1):
        assert page.locator(f'#q{i} .leader').count() == expected
    page.locator('#q2 .leader').hover()
    assert 'Athens, GA' in page.inner_text('#chart-tip')
    page.keyboard.press('Escape')
    assert page.locator('#chart-tip').is_hidden()
    fixed = page.inner_text('#q1')
    page.select_option('#exact', '34')
    page.fill('#floor', '0')
    page.fill('#ceiling', '9999')
    page.fill('#budget', '0')
    page.select_option('#period', '2023')
    assert 'No qualifying' in page.inner_text('#q8')
    assert '0 qualifying' in page.inner_text('#q10')
    assert page.locator('#q9 b').first.inner_text() == '0'
    page.select_option('#feature', 'Unknown')
    page.fill('#start', '1.2')
    assert page.input_value('#near') == '1.2'
    page.click('#map button')
    assert page.input_value('#uni') == 'Purdue University'
    state = page.inner_text('#stats')
    page.reload()
    page.wait_for_selector('#q10')
    assert state == page.inner_text('#stats') and page.input_value('#exact') == '34'
    assert fixed == page.inner_text('#q1')
    page.click('#reset')
    page.click('summary')
    page.click('th button')
    assert 'Ann Arbor' in page.locator('#results td').first.inner_text()
    page.click('#theme')
    for width in (1280, 820, 375, 320):
        page.set_viewport_size({'width': width, 'height': 900})
        assert page.evaluate('document.body.scrollWidth') <= width
        page.locator('#map').scroll_into_view_if_needed()
        for pin in page.locator('#map button').all():
            pin.click(trial=True, timeout=1500)


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=root)) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as engine:
            browser = engine.chromium.launch(executable_path=which('chromium'))
            tab = browser.new_page()
            tab.goto(f'http://127.0.0.1:{server.server_port}')
            check(tab)
            browser.close()
        server.shutdown()
    print('All checks passed')

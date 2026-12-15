"""Serve the static project and cross-check the rendered analyses against SQLite."""
from calendar import month_name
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


def check_interactions(page):
    def fixed():
        return [page.inner_html(f'#q{i}') for i in range(1, 7)]

    baseline = fixed()
    for choice, predicate in [('Any', '1'), ('Yes', 'has_basement=1'),
                              ('No', 'has_basement=0'), ('Unknown', 'has_basement is null')]:
        page.select_option('#feature', choice)
        prices = values('sale_price', valid+' and '+predicate)
        stats = page.locator('#stats strong').all_inner_texts()
        assert stats[:2] == [money(median(prices)), f'{len(prices):,}']
        print(choice, stats[:2])
        assert fixed() == baseline

    page.click('#reset')
    page.fill('#start', '1.25')
    page.fill('#end', '8.5')
    assert page.input_value('#near') == '1.25'
    assert page.input_value('#far') == '8.5'
    page.fill('#start', '1.2')
    page.press('#near', 'ArrowRight')
    page.press('#far', 'ArrowLeft')
    assert page.input_value('#start') == '1.3' and page.input_value('#end') == '8.4'
    pin = page.locator('#map button').first
    pin.focus()
    assert 'Purdue University' in page.inner_text('#chart-tip')
    pin.press('Enter')
    assert pin.get_attribute('aria-pressed') == 'true'
    page.click('#places button')
    for key, selection in [('year', '2024'), ('bed', '2'), ('feature', 'No'),
                           ('left', 'Davis, CA'), ('right', 'Urbana, IL')]:
        page.select_option('#'+key, selection)
    page.fill('#low', '125000')
    page.fill('#high', '475000')
    assert '$659,100' in page.inner_text('#difference')
    assert fixed() == baseline

    cases = [
        (2, 100000, 250000, 'Madison, WI', 2024, 'University of Michigan', 500000, 2),
        (4, 300000, 450000, 'Davis, CA', 2023, 'University of Florida', 350000, 4),
        (5, 500000, 900000, 'Champaign, IL', 2026, 'University of Georgia', 800000, 5)
    ]
    cities = set(values(place))
    for beds, low, high, town, year, campus, budget, least in cases:
        for k, v in [('exact', beds), ('market', town), ('period', year),
                     ('area', campus), ('least', least)]:
            page.select_option('#'+k, str(v))
        for k, v in [('floor', low), ('ceiling', high), ('budget', budget)]:
            page.fill('#'+k, str(v))
        for q, field, clause, args, render in [
            (7, 'sale_price', 'beds=?', (beds,), money),
            (8, days, 'sale_price between ? and ?', (low, high), lambda x: f'{x:g} days')
        ]:
            actual = page.locator(f'#q{q} .row').evaluate_all(
                'rows=>Object.fromEntries(rows.map(r=>[r.firstChild.textContent,[r.querySelector("b").textContent,r.lastChild.textContent]]))')
            medians = {}
            for name in cities:
                group = values(field, f'{valid} and {place}=? and {clause}', name, *args)
                expected = '—'
                if group:
                    medians[name] = median(group)
                    expected = render(medians[name])
                assert actual[name] == [expected, f'{len(group):,} sales']
            best = min(medians.values())
            winners = {name for name in medians if medians[name] == best}
            assert set(page.locator(f'#q{q} .leader span:first-child').all_inner_texts()) == winners
            answer = page.inner_text(f'#q{q} .answer')
            assert render(best) in answer and all(name in answer for name in winners)
            print(q, answer)
        counts = [values('count(*)', place+'=? and sale_date like ?', town, f'{year}-{m:02}-%')[0]
                  for m in range(1, 13)]
        assert page.locator('#q9 b').all_inner_texts() == [str(n) for n in counts]
        answer = page.inner_text('#q9 .answer')
        assert all(month_name[m] in answer for m, n in enumerate(counts, 1) if n == max(counts))
        assert f'{max(counts)} sales' in answer
        distances = values('miles_to_campus', valid+' and university=? and sale_price<=? and beds>=?',
                           campus, budget, least)
        assert f'{median(distances):g} miles across {len(distances):,}' in page.inner_text('#q10 .answer')
        assert [sum(i <= d < i+1 for d in distances) for i in range(16)] == [
            int(n.replace(',', '')) for n in page.locator('#q10 b').all_inner_texts()]
        print(answer, page.inner_text('#q10 .answer'))
        assert fixed() == baseline

    def state(tab):
        return tab.evaluate('Array.from(document.querySelectorAll("input,select"),e=>[e.id,e.value])')
    copy = page.context.browser.new_page()
    copy.goto(page.url)
    copy.wait_for_selector('#q10')
    assert state(page) == state(copy)
    for selector in ['#stats', '#pair', '#location', '#active', '#questions']:
        assert page.inner_text(selector) == copy.inner_text(selector)
    copy.close()
    page.click('#active button')
    assert page.input_value('#town') == 'Any'
    page.click('#reset')
    assert page.is_disabled('#reset') and '35,371' in page.inner_text('#stats')
    assert fixed() == baseline
    page.click('summary')
    for i in range(3):
        button = page.locator('#results th button').nth(i)
        for direction in ('ascending', 'descending'):
            button.press('Enter')
            assert page.locator('#results th').nth(i).get_attribute('aria-sort') == direction
            assert button.evaluate('b=>document.activeElement===b')
            column = page.locator(f'#results td:nth-child({i+1})').all_inner_texts()
            if i:
                column = [float(x.strip('$').replace(',', '')) for x in column]
            assert column == sorted(column, reverse=direction == 'descending')
    assert fixed() == baseline


def check_polish(page):
    assert page.title() == 'College Town Housing Market Analysis'
    words = ' '.join(page.locator('#story p').all_inner_texts()).split()
    assert 150 <= len(words) <= 300
    assert page.text_content('#reflection h3') == 'P2: Working with a Coding Agent'
    reflection = page.locator('#reflection p').all_inner_texts()
    assert len(reflection) == 3
    count = len(' '.join(reflection).split())
    assert 150 <= count <= 300
    print(f'P1 {len(words)} words, P2 {count} words')
    for condition in ['1', valid]:
        prices = values('sale_price', condition)
        athens = values('sale_price', condition+" and city='Athens'")
        for group in [prices, athens]:
            assert money(mean(group)) in page.inner_text('#story')
            assert money(median(group)) in page.inner_text('#story')
    expected = [
        ['Davis, CA', '$889,000'],
        ['Athens, GA', '32.805%', '$81,510,000', '$491,376.90', '$462,575.39', '$370,000'],
        ['Athens, GA falls 2', 'Madison, WI rises 1', 'State College, PA rises 1'],
        ['Illinois', '7.551%', 'Davis', '-1.667%', 'Chapel Hill', '-4.631%'],
        ['Illinois', 'Michigan', 'Virginia', 'Wisconsin', '7 days', 'Georgia', '27 days'],
        ['Illinois', '1.930%', 'Purdue', '0.630%'],
        ['Champaign, IL', '$215,000'],
        ['Ann Arbor', 'Carrboro', 'Champaign', 'Charlottesville', 'Madison', '7 days'],
        ['June', '130 sales'],
        ['3.8 miles', '3,169 sales']
    ]
    for i, parts in enumerate(expected, 1):
        answer = page.inner_text(f'#q{i} .answer')
        assert all(part in answer for part in parts), answer
    for width in [1366, 390]:
        page.set_viewport_size({'width': width, 'height': 850})
        for i in range(1, 11):
            chart = page.locator(f'#q{i} figure')
            assert chart.locator('figcaption small').inner_text()
            first = chart.locator('.row').first
            first.evaluate('r=>r.scrollIntoView({block:"center"})')
            page.mouse.move(1, 1)
            first.hover()
            tip = page.locator('#chart-tip')
            assert tip.is_visible() and first.locator('b').inner_text() in tip.inner_text(), (width,i,tip.text_content())
            first.press('ArrowDown')
            assert chart.locator('.row').nth(1).evaluate('r=>r===document.activeElement')
            assert tip.is_visible()
            rect = tip.bounding_box()
            assert rect['x'] >= 0 and rect['x'] + rect['width'] <= width
            page.keyboard.press('Escape')
            assert not tip.is_visible()
        page.click('#theme')
    for width in [320, 360, 390, 768, 951, 1024, 1440]:
        page.set_viewport_size({'width': width, 'height': 850})
        assert page.evaluate('document.body.scrollWidth') <= width
        assert page.evaluate('''Array.from(document.querySelectorAll(
            ".row span,.row b,figcaption,.metrics strong,#stats strong,.choice span"
        )).every(e=>e.scrollWidth<=e.clientWidth+1)'''), width
    page.route('**/*.csv', lambda route: route.abort(), times=1)
    page.reload()
    page.wait_for_selector('#retry', timeout=5000)
    page.click('#retry')
    page.wait_for_selector('#q10')
    assert page.locator('#loading').is_hidden()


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
        assert f'{100*(mean(a)-median(a))/median(a):.3f}%' in row(2, city)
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
            check_polish(tab)
            check(tab)
            tab.goto(tab.url.split('?')[0])
            tab.wait_for_selector('#q10')
            check_interactions(tab)
            browser.close()
        server.shutdown()
    print('All checks passed')

import { afterEach, describe, expect, it, vi } from 'vitest';
import { querySchedule } from './scheduleClient';

const flight = {
  no: 'TEST1', fromCode: 'pvg', toCode: 'KMG',
  depISO: '2026-12-10T20:35', arrISO: '2026-12-11T00:20',
};
const lookup = () => querySchedule('flight', '上海', '昆明', '2026-12-10');

function reply(body: unknown, status = 200) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(body, { status })));
}
afterEach(() => vi.unstubAllGlobals());

describe('行程段班次候选', () => {
  it('保留上海两个机场的跨日航班，沿用接口来源', async () => {
    reply({ ok: true, source: 'skiplagged', options: [flight, { ...flight, fromCode: 'SHA' }] });
    const result = await lookup();
    expect(result.options.map(option => option.fromCode)).toEqual(['PVG', 'SHA']);
    expect(result.options[0]).toMatchObject({ durationText: '3小时45分', verified: false, source: 'skiplagged' });
  });
  it.each([
    { fromCode: 'PEK' }, { toCode: 'PVG' }, { toCode: '' }, { source: '12306' },
    { source: 'unknown' }, { depISO: '2026-12-11T20:35' }, { depISO: '2026-12-10T24:00' },
    { arrISO: '2027-02-30T00:20' }, { arrISO: '2026-12-10T20:34' },
  ])('丢弃与查询不符或不可用的记录 %o', async override => {
    reply({ ok: true, source: 'skiplagged', options: [{ ...flight, ...override }] });
    expect(await lookup()).toMatchObject({ ok: false, options: [] });
  });
  it('无来源时保留待选状态', async () => {
    reply({ ok: true, options: [flight] });
    expect((await lookup()).options).toEqual([]);
  });
  it('HTTP 失败时不能采用响应中的班次', async () => {
    reply({ ok: true, source: 'skiplagged', options: [flight] }, 503);
    expect(await lookup()).toMatchObject({ ok: false, reason: 'offline', options: [] });
  });
  it('无效日期不发出查询', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect((await querySchedule('flight', '上海', '昆明', '2026-02-29')).reason).toBe('bad-request');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('火车站代码不套用机场校验', async () => {
    reply({ ok: true, source: '12306', options: [{ ...flight, fromCode: 'SHH', toCode: 'KMM' }] });
    expect((await querySchedule('train', '上海', '昆明', '2026-12-10')).options).toHaveLength(1);
  });
});

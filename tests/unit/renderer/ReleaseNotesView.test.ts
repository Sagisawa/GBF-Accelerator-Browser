// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ReleaseNotesView from '@renderer/components/ReleaseNotesView.vue'

describe('ReleaseNotesView.vue', () => {
  it('renders heading size hierarchy, bullet list, bold text, and inline code chips', () => {
    const wrapper = mount(ReleaseNotesView, {
      props: {
        notes: [
          '# Major Heading',
          '## 更新内容',
          '### Minor Heading',
          '- **扩展能力缺口提示**：支持 `chrome.webRequest` 提示',
        ].join('\n'),
      },
    })

    const headings = wrapper.findAll('h3')
    expect(headings).toHaveLength(3)
    expect(headings[0].text()).toBe('Major Heading')
    expect(headings[0].classes()).toContain('text-[15px]')
    expect(headings[1].text()).toBe('更新内容')
    expect(headings[1].classes()).toContain('text-[14px]')
    expect(headings[2].text()).toBe('Minor Heading')
    expect(headings[2].classes()).toContain('text-[13px]')

    const listItems = wrapper.findAll('ul > li')
    expect(listItems).toHaveLength(1)
    expect(listItems[0].find('strong').text()).toBe('扩展能力缺口提示')
    expect(listItems[0].find('code.code-chip').text()).toBe('chrome.webRequest')

    wrapper.unmount()
  })

  it('renders emptyText when notes are empty or null', () => {
    const wrapper = mount(ReleaseNotesView, {
      props: {
        notes: null,
        emptyText: '暂无更新说明',
      },
    })

    expect(wrapper.text()).toBe('暂无更新说明')
    expect(wrapper.findAll('h3')).toHaveLength(0)
    expect(wrapper.findAll('ul')).toHaveLength(0)

    wrapper.unmount()
  })
})

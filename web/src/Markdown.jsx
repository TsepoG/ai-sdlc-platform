// @ts-check
import ReactMarkdown from 'react-markdown';

/**
 * Show version content: Markdown rendered without any raw HTML (skipped, never injected), or
 * plain text and JSON as they are.
 * @param {{ content: string, format: string }} props Content and its format.
 * @returns {import('react').ReactElement} The rendered content.
 */
export function Content({ content, format }) {
  if (format !== 'markdown') {
    return <pre className="content">{content}</pre>;
  }
  return (
    <div className="content">
      <ReactMarkdown skipHtml>{content}</ReactMarkdown>
    </div>
  );
}

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  XMarkIcon,
  SparklesIcon,
  PaperAirplaneIcon,
  MicrophoneIcon,
  PaperClipIcon,
  LinkIcon,
  FaceSmileIcon,
  PhotoIcon,
  PencilSquareIcon,
  ListBulletIcon
} from '@heroicons/react/24/outline';
import { sendEmail, processAICommand } from '../../services/api';
import { useEmailContext } from '../../context/EmailContext';
import useVoiceControl from '../../hooks/useVoiceControl';
import toast from 'react-hot-toast';

const EMOJI_GROUPS = [
  {
    label: 'Smileys',
    emojis: ['😊', '😄', '😁', '🙏', '👍', '👏', '🎉', '🔥', '❤️', '✨']
  },
  {
    label: 'Work & Mail',
    emojis: ['📧', '📅', '✅', '🚀', '💡', '📌', '📝', '💼', '⏰', '📎']
  },
  {
    label: 'Seasonal',
    emojis: ['🎄', '🎁', '🥳', '🌟', '☀️', '🌈', '☕', '🤝', '💯', '🙌']
  }
];

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB total

const escapeHtml = (str = '') =>
  str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const plainTextToHtml = (text = '') => {
  if (!text) return '';
  if (/<(?:br|p|div|b|strong|i|em|u|s|ul|ol|li|a|img)\b[^>]*>/i.test(text)) {
    return text;
  }
  return escapeHtml(text).replace(/\n/g, '<br>');
};

const formatFileSize = (bytes = 0) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const EmailCompose = ({ onClose, initialTo = '', initialSubject = '', initialBody = '' }) => {
  const { saveDraft, composeData, markAssistantMessageSent, userProfile } = useEmailContext();
  const [to, setTo] = useState(initialTo);
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState(initialBody);
  const [htmlBody, setHtmlBody] = useState(() => plainTextToHtml(initialBody));
  const [sending, setSending] = useState(false);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [showAiDraft, setShowAiDraft] = useState(false);
  const [generatingAi, setGeneratingAi] = useState(false);

  // Gmail-style toolbar states
  const [showFormatting, setShowFormatting] = useState(false);
  const [showLinkPopover, setShowLinkPopover] = useState(false);
  const [linkText, setLinkText] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showPhotoPopover, setShowPhotoPopover] = useState(false);
  const [photoUrl, setPhotoUrl] = useState('');
  const [attachments, setAttachments] = useState([]);

  const editorRef = useRef(null);
  const savedRangeRef = useRef(null);
  const fileInputRef = useRef(null);
  const photoInputRef = useRef(null);

  const syncFromEditor = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    setHtmlBody(el.innerHTML);
    setBody(el.innerText || '');
  }, []);

  const setEditorContent = useCallback((textOrHtml) => {
    const converted = plainTextToHtml(textOrHtml);
    setHtmlBody(converted);
    if (editorRef.current) {
      editorRef.current.innerHTML = converted;
      setBody(editorRef.current.innerText || '');
    } else {
      setBody(textOrHtml);
    }
  }, []);

  // Speech-to-text dictation hook
  const { isListening, toggleListening } = useVoiceControl({
    onDictate: (spokenText) => {
      const currentText = (editorRef.current?.innerText ?? body ?? '').trim();
      const nextText = currentText ? `${currentText} ${spokenText}` : spokenText;
      setEditorContent(nextText);
      toast('🎙️ Transcribed speech', { icon: '✍️', id: 'voice-dictate' });
    }
  });

  // Synchronize state if props change dynamically
  useEffect(() => {
    if (initialTo !== undefined) setTo(initialTo);
    if (initialSubject !== undefined) setSubject(initialSubject);
    if (initialBody !== undefined) {
      setEditorContent(initialBody);
    }
  }, [initialTo, initialSubject, initialBody, setEditorContent]);

  // Close compose on Escape key
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const saveSelection = () => {
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0 && editorRef.current?.contains(selection.anchorNode)) {
      savedRangeRef.current = selection.getRangeAt(0).cloneRange();
    }
  };

  const restoreSelection = () => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const selection = window.getSelection();
    if (savedRangeRef.current && selection) {
      selection.removeAllRanges();
      selection.addRange(savedRangeRef.current);
    }
  };

  const applyFormat = (command, value = null) => {
    restoreSelection();
    document.execCommand(command, false, value);
    saveSelection();
    syncFromEditor();
  };

  const insertHtmlAtCursor = (htmlSnippet) => {
    restoreSelection();
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0 && editorRef.current?.contains(selection.anchorNode)) {
      document.execCommand('insertHTML', false, htmlSnippet);
    } else if (editorRef.current) {
      editorRef.current.innerHTML += htmlSnippet;
    }
    saveSelection();
    syncFromEditor();
  };

  const handleSend = async () => {
    const currentPlain = (editorRef.current?.innerText ?? body ?? '').trim();
    const currentHtml = editorRef.current?.innerHTML ?? htmlBody;
    const hasInlineMedia = /<img\b/i.test(currentHtml);

    if (!to || !subject || (!currentPlain && !hasInlineMedia && attachments.length === 0)) {
      toast.error('Please fill in recipient, subject, and message');
      return;
    }

    setSending(true);
    try {
      await sendEmail({
        to,
        subject,
        body: currentPlain || ' ',
        html: currentHtml,
        attachments
      });
      if (composeData?.assistantMessageId) {
        markAssistantMessageSent(composeData.assistantMessageId);
      }
      toast.success('Email sent successfully!');
      onClose();
    } catch (error) {
      toast.error(error.message || 'Failed to send email');
    } finally {
      setSending(false);
    }
  };

  const handleAiGenerate = async () => {
    if (!aiPrompt.trim()) return;
    setGeneratingAi(true);
    try {
      const trimmedPrompt = aiPrompt.trim();
      const commandText = /^(?:compose|send|write)\b/i.test(trimmedPrompt)
        ? trimmedPrompt
        : `Compose an email: ${trimmedPrompt}`;
      const response = await processAICommand(commandText);
      const parsedTo = response.result?.to || response.data?.to || '';
      const parsedSubject = response.result?.subject || response.data?.subject || '';
      const parsedBody = response.result?.body || response.data?.body || '';

      if (parsedTo && !to.trim()) {
        setTo(parsedTo);
      }
      if (parsedSubject && !subject.trim()) {
        setSubject(parsedSubject);
      }
      if (parsedBody) {
        setEditorContent(parsedBody);
      } else {
        setEditorContent(
          `Hi,\n\nI am writing regarding ${trimmedPrompt}.\n\nPlease let me know if you have any questions or if we can discuss this further.\n\nBest regards`
        );
        if (!parsedSubject && !subject.trim()) {
          setSubject(`Update regarding ${trimmedPrompt}`);
        }
      }
      toast.success('✨ AI Draft generated!');
      setShowAiDraft(false);
      setAiPrompt('');
    } catch (err) {
      setEditorContent(
        `Hi,\n\nI am writing regarding ${aiPrompt}.\n\nPlease let me know if you have any questions or if we can discuss this further.\n\nBest regards`
      );
      if (!subject) setSubject(`Update regarding ${aiPrompt}`);
      setShowAiDraft(false);
      toast.success('Draft generated');
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleSaveDraft = async () => {
    const currentPlain = (editorRef.current?.innerText ?? body ?? '').trim();
    if (!to && !subject && !currentPlain) {
      toast.error('Draft is empty');
      return;
    }
    setIsSavingDraft(true);
    try {
      await saveDraft({
        id: composeData?.draftId,
        to,
        subject,
        body: editorRef.current?.innerHTML || currentPlain
      });
      toast.success('Draft saved successfully');
      onClose();
    } catch (e) {
      toast.error('Failed to save draft');
    } finally {
      setIsSavingDraft(false);
    }
  };

  const handleFileAttach = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const currentTotal = attachments.reduce((sum, item) => sum + (item.size || 0), 0);
    const incomingTotal = files.reduce((sum, f) => sum + f.size, 0);
    if (currentTotal + incomingTotal > MAX_ATTACHMENT_BYTES) {
      toast.error('Total attachments cannot exceed 10 MB');
      return;
    }

    try {
      const encoded = await Promise.all(
        files.map(
          (file) =>
            new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => {
                const result = String(reader.result || '');
                const base64 = result.includes(',') ? result.split(',')[1] : result;
                resolve({
                  filename: file.name,
                  contentType: file.type || 'application/octet-stream',
                  size: file.size,
                  content: base64
                });
              };
              reader.onerror = reject;
              reader.readAsDataURL(file);
            })
        )
      );
      setAttachments((prev) => [...prev, ...encoded]);
      toast.success(`Attached ${encoded.length} file${encoded.length > 1 ? 's' : ''}`);
    } catch {
      toast.error('Failed to read attached file');
    }
  };

  const handleRemoveAttachment = (index) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const handleOpenLinkPopover = () => {
    saveSelection();
    const selectedText = window.getSelection()?.toString() || '';
    setLinkText(selectedText);
    setLinkUrl('');
    setShowEmojiPicker(false);
    setShowPhotoPopover(false);
    setShowLinkPopover((prev) => !prev);
  };

  const handleInsertLink = () => {
    const rawUrl = linkUrl.trim();
    if (!rawUrl) {
      toast.error('Please enter a URL');
      return;
    }
    const normalizedUrl = /^https?:\/\//i.test(rawUrl) || /^mailto:/i.test(rawUrl)
      ? rawUrl
      : `https://${rawUrl}`;
    const display = escapeHtml(linkText.trim() || normalizedUrl);
    const safeHref = escapeHtml(normalizedUrl);
    insertHtmlAtCursor(
      `<a href="${safeHref}" target="_blank" rel="noopener noreferrer" style="color:#4f46e5;text-decoration:underline;">${display}</a>&nbsp;`
    );
    setShowLinkPopover(false);
    setLinkText('');
    setLinkUrl('');
  };

  const handleInsertEmoji = (emoji) => {
    insertHtmlAtCursor(emoji);
    setShowEmojiPicker(false);
  };

  const handlePhotoUpload = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Image must be under 5 MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (dataUrl) {
        insertHtmlAtCursor(
          `<br><img src="${dataUrl}" alt="${escapeHtml(file.name)}" style="max-width:100%;max-height:280px;border-radius:12px;margin:8px 0;" /><br>`
        );
        setShowPhotoPopover(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleInsertPhotoUrl = () => {
    const url = photoUrl.trim();
    if (!url) {
      toast.error('Please enter an image URL');
      return;
    }
    const safeUrl = escapeHtml(url);
    insertHtmlAtCursor(
      `<br><img src="${safeUrl}" alt="Inserted image" style="max-width:100%;max-height:280px;border-radius:12px;margin:8px 0;" /><br>`
    );
    setPhotoUrl('');
    setShowPhotoPopover(false);
  };

  const handleInsertSignature = () => {
    const sig = (userProfile?.signature || `--\nBest regards,\n${userProfile?.name || 'User Account'}`).trim();
    const currentText = (editorRef.current?.innerText ?? '').trim();
    if (currentText.includes(sig)) {
      toast('Signature is already in your message');
      return;
    }
    const sigHtml = `<br><br><div style="color:#64748b;">${plainTextToHtml(sig)}</div>`;
    if (editorRef.current) {
      editorRef.current.innerHTML = (editorRef.current.innerHTML || '') + sigHtml;
      syncFromEditor();
    }
    toast.success('Signature inserted');
  };

  return (
    <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-md flex items-center justify-center z-50 p-4 animate-fadeIn">
      <div className="glass w-full max-w-2xl rounded-3xl shadow-2xl border border-white/60 dark:border-white/10 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200/70 dark:border-slate-800/80 flex items-center justify-between bg-white/40 dark:bg-slate-900/40">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-indigo-500 to-purple-600 flex items-center justify-center text-white shadow-sm">
              <PaperAirplaneIcon width={16} height={16} style={{ width: '1rem', height: '1rem' }} className="w-4 h-4 -rotate-45" />
            </div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {composeData?.draftId ? 'Edit Draft' : 'New Message'}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-slate-100/60 dark:hover:bg-slate-800/60 transition-colors"
          >
            <XMarkIcon width={20} height={20} style={{ width: '1.25rem', height: '1.25rem' }} className="w-5 h-5" />
          </button>
        </div>

        {/* AI Prompt Drawer */}
        {showAiDraft && (
          <div className="p-4 bg-gradient-to-r from-indigo-500/15 via-purple-500/15 to-pink-500/15 border-b border-indigo-500/20 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400 flex items-center gap-1.5">
                <SparklesIcon width={14} height={14} style={{ width: '0.875rem', height: '0.875rem' }} className="w-3.5 h-3.5" />
                Draft with AI Assistant
              </span>
              <button
                onClick={() => setShowAiDraft(false)}
                className="text-[11px] text-slate-400 hover:text-slate-600"
              >
                Close
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder="E.g. Politely request project status update from team..."
                className="flex-1 px-3 py-2 text-xs bg-white/80 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                onKeyDown={(e) => e.key === 'Enter' && handleAiGenerate()}
              />
              <button
                onClick={handleAiGenerate}
                disabled={generatingAi || !aiPrompt.trim()}
                className="px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold disabled:opacity-50 flex items-center gap-1 shadow-sm"
              >
                {generatingAi ? 'Drafting...' : 'Generate'}
              </button>
            </div>
          </div>
        )}

        {/* Fields Area */}
        <div className="p-6 space-y-4 overflow-y-auto flex-1">
          {/* To Field */}
          <div className="flex items-center gap-3 border-b border-slate-200/60 dark:border-slate-800/60 pb-2">
            <span className="text-xs font-semibold text-slate-400 dark:text-slate-500 w-12">
              To:
            </span>
            <input
              type="email"
              placeholder="recipient@example.com"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="flex-1 bg-transparent text-xs font-medium text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none"
            />
          </div>

          {/* Subject Field */}
          <div className="flex items-center gap-3 border-b border-slate-200/60 dark:border-slate-800/60 pb-2">
            <span className="text-xs font-semibold text-slate-400 dark:text-slate-500 w-12">
              Subject:
            </span>
            <input
              type="text"
              placeholder="Subject line"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="flex-1 bg-transparent text-xs font-medium text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none"
            />
          </div>

          {/* AI Helper & Dictation Toolbar */}
          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] text-slate-400">Message</span>
            <div className="flex items-center space-x-3">
              <button
                type="button"
                onClick={toggleListening}
                className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-xl transition-all ${
                  isListening
                    ? 'bg-rose-500 text-white animate-pulse shadow-md shadow-rose-500/25'
                    : 'text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
                title={isListening ? 'Click to stop voice dictation' : 'Speech-to-text dictation (speak into microphone)'}
              >
                <MicrophoneIcon width={14} height={14} style={{ width: '0.875rem', height: '0.875rem' }} className="w-3.5 h-3.5" />
                <span>{isListening ? 'Listening...' : 'Voice Dictate'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowAiDraft(!showAiDraft)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                <SparklesIcon width={14} height={14} style={{ width: '0.875rem', height: '0.875rem' }} className="w-3.5 h-3.5" />
                <span>Draft with AI</span>
              </button>
            </div>
          </div>

          {/* Formatting Options Bar (toggled by Aa) */}
          {showFormatting && (
            <div className="flex flex-wrap items-center gap-1 p-1.5 rounded-xl bg-white/70 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 shadow-sm">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormat('bold')}
                title="Bold"
                className="px-2 py-1 text-xs font-bold rounded-lg text-slate-700 dark:text-slate-200 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 hover:text-indigo-600"
              >
                B
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormat('italic')}
                title="Italic"
                className="px-2 py-1 text-xs italic font-serif rounded-lg text-slate-700 dark:text-slate-200 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 hover:text-indigo-600"
              >
                I
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormat('underline')}
                title="Underline"
                className="px-2 py-1 text-xs underline rounded-lg text-slate-700 dark:text-slate-200 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 hover:text-indigo-600"
              >
                U
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormat('strikeThrough')}
                title="Strikethrough"
                className="px-2 py-1 text-xs line-through rounded-lg text-slate-700 dark:text-slate-200 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 hover:text-indigo-600"
              >
                S
              </button>
              <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-1" />
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormat('insertUnorderedList')}
                title="Bulleted list"
                className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 hover:text-indigo-600"
              >
                <ListBulletIcon width={14} height={14} className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormat('insertOrderedList')}
                title="Numbered list"
                className="px-2 py-1 text-[11px] font-semibold rounded-lg text-slate-700 dark:text-slate-200 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 hover:text-indigo-600"
              >
                1.
              </button>
              <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-1" />
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormat('removeFormat')}
                title="Clear formatting"
                className="px-2 py-1 text-[11px] font-medium rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                Tx
              </button>
            </div>
          )}

          {/* Rich Text Body Editor */}
          <div className="relative">
            <div
              ref={editorRef}
              contentEditable
              suppressContentEditableWarning
              onInput={syncFromEditor}
              onBlur={saveSelection}
              onMouseUp={saveSelection}
              onKeyUp={saveSelection}
              data-placeholder="Write your email here..."
              className="w-full min-h-[200px] max-h-[300px] overflow-y-auto p-3 rounded-2xl bg-white/50 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-800/60 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40 font-sans leading-relaxed empty:before:content-[attr(data-placeholder)] empty:before:text-slate-400"
            />
          </div>

          {/* Attachments Preview Chips */}
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {attachments.map((att, idx) => (
                <div
                  key={`${att.filename}-${idx}`}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-200/70 dark:border-indigo-800/60 text-xs text-slate-700 dark:text-slate-200"
                >
                  <PaperClipIcon width={13} height={13} className="w-3.5 h-3.5 text-indigo-500 flex-shrink-0" />
                  <span className="font-medium truncate max-w-[160px]">{att.filename}</span>
                  <span className="text-[10px] text-slate-400">({formatFileSize(att.size)})</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveAttachment(idx)}
                    className="text-slate-400 hover:text-rose-500 transition-colors"
                    title="Remove attachment"
                  >
                    <XMarkIcon width={14} height={14} className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Insert Link Popover */}
          {showLinkPopover && (
            <div className="p-3 rounded-2xl bg-white/90 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 shadow-lg space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">Insert Link</span>
                <button
                  type="button"
                  onClick={() => setShowLinkPopover(false)}
                  className="text-[11px] text-slate-400 hover:text-slate-600"
                >
                  Cancel
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={linkText}
                  onChange={(e) => setLinkText(e.target.value)}
                  placeholder="Display text (optional)"
                  className="px-2.5 py-1.5 text-xs rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
                <input
                  type="url"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://example.com"
                  onKeyDown={(e) => e.key === 'Enter' && handleInsertLink()}
                  className="px-2.5 py-1.5 text-xs rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleInsertLink}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
                >
                  Insert Link
                </button>
              </div>
            </div>
          )}

          {/* Insert Emoji Popover */}
          {showEmojiPicker && (
            <div className="p-3 rounded-2xl bg-white/95 dark:bg-slate-800/95 border border-slate-200 dark:border-slate-700 shadow-lg space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">Insert Emoji</span>
                <button
                  type="button"
                  onClick={() => setShowEmojiPicker(false)}
                  className="text-[11px] text-slate-400 hover:text-slate-600"
                >
                  Close
                </button>
              </div>
              <div className="space-y-2">
                {EMOJI_GROUPS.map((group) => (
                  <div key={group.label}>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                      {group.label}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {group.emojis.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => handleInsertEmoji(emoji)}
                          className="w-7 h-7 rounded-lg hover:bg-indigo-50 dark:hover:bg-slate-700 flex items-center justify-center text-base transition-transform hover:scale-110"
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Insert Photo Popover */}
          {showPhotoPopover && (
            <div className="p-3 rounded-2xl bg-white/90 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 shadow-lg space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">Insert Photo</span>
                <button
                  type="button"
                  onClick={() => setShowPhotoPopover(false)}
                  className="text-[11px] text-slate-400 hover:text-slate-600"
                >
                  Cancel
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800 text-xs font-semibold hover:bg-indigo-100"
                >
                  Upload from Computer
                </button>
                <input
                  type="url"
                  value={photoUrl}
                  onChange={(e) => setPhotoUrl(e.target.value)}
                  placeholder="Or paste image URL (https://...)"
                  onKeyDown={(e) => e.key === 'Enter' && handleInsertPhotoUrl()}
                  className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
                <button
                  type="button"
                  onClick={handleInsertPhotoUrl}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
                >
                  Insert
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Hidden File Inputs */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          onChange={handleFileAttach}
          className="hidden"
        />
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          onChange={handlePhotoUpload}
          className="hidden"
        />

        {/* Modal Footer with Gmail-style Compose Toolbar */}
        <div className="px-6 py-3.5 border-t border-slate-200/70 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3 bg-white/40 dark:bg-slate-900/40">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={handleSend}
              disabled={sending}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-700 hover:from-indigo-500 hover:via-purple-500 hover:to-indigo-600 text-white text-xs font-semibold shadow-md shadow-indigo-500/25 transition-all hover:shadow-lg disabled:opacity-50 mr-1"
            >
              <PaperAirplaneIcon width={14} height={14} style={{ width: '0.875rem', height: '0.875rem' }} className="w-3.5 h-3.5" />
              {sending ? 'Sending...' : 'Send Message'}
            </button>

            {/* Gmail-style Action Icons */}
            <button
              type="button"
              onClick={() => setShowFormatting((prev) => !prev)}
              title="Formatting options"
              className={`px-2 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                showFormatting
                  ? 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100/70 dark:hover:bg-slate-800/70'
              }`}
            >
              Aa
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Attach files"
              className="p-1.5 rounded-xl text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100/70 dark:hover:bg-slate-800/70 transition-colors"
            >
              <PaperClipIcon width={16} height={16} className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleOpenLinkPopover}
              title="Insert link"
              className={`p-1.5 rounded-xl transition-colors ${
                showLinkPopover
                  ? 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100/70 dark:hover:bg-slate-800/70'
              }`}
            >
              <LinkIcon width={16} height={16} className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                saveSelection();
                setShowLinkPopover(false);
                setShowPhotoPopover(false);
                setShowEmojiPicker((prev) => !prev);
              }}
              title="Insert emoji"
              className={`p-1.5 rounded-xl transition-colors ${
                showEmojiPicker
                  ? 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100/70 dark:hover:bg-slate-800/70'
              }`}
            >
              <FaceSmileIcon width={16} height={16} className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                saveSelection();
                setShowLinkPopover(false);
                setShowEmojiPicker(false);
                setShowPhotoPopover((prev) => !prev);
              }}
              title="Insert photo"
              className={`p-1.5 rounded-xl transition-colors ${
                showPhotoPopover
                  ? 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100/70 dark:hover:bg-slate-800/70'
              }`}
            >
              <PhotoIcon width={16} height={16} className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleInsertSignature}
              title="Insert signature"
              className="p-1.5 rounded-xl text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100/70 dark:hover:bg-slate-800/70 transition-colors"
            >
              <PencilSquareIcon width={16} height={16} className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSaveDraft}
              disabled={isSavingDraft}
              className="px-3 py-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 rounded-xl border border-indigo-200/60 dark:border-indigo-800/60 transition-colors disabled:opacity-50"
            >
              {isSavingDraft ? 'Saving...' : 'Save Draft'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/60 dark:hover:bg-slate-800/60 rounded-xl transition-colors"
            >
              Discard
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default EmailCompose;
